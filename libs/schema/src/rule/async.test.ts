import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Schema } from '../schema/index.js'
import { bindSchema } from '../schema/shared.js'
import { Rule } from './index.js'

const base = Schema.from<string>('base', (value) =>
	typeof value === 'string'
		? { valid: true, value }
		: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
)

it('infers async Schema arguments on applied Rules before executing callbacks', async () => {
	let calls = 0
	const rule = Rule.from({
		arguments: [Argument.schema(), Argument.optional(Argument.record(Argument.list(Argument.schema())))],
		compile:
			(
				_child: Schema<unknown, unknown, boolean>,
				_nested?: Record<string, readonly Schema<unknown, unknown, boolean>[]>,
			) =>
			(value) => {
				calls += 1
				return { valid: true, value }
			},
	})
	const child = Schema.from<string, true>('child', (value) => ({ valid: true, value: String(value) }), true)
	const authored = bindSchema(base, { rule }, { type: 'base', arguments: [], descriptors: [] })
	const direct = authored.rule(child)
	const nested = authored.rule(base, { children: [child] })
	const sync = authored.rule(base)
	expectTypeOf<typeof direct.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof nested.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof sync.async>().toEqualTypeOf<false>()
	const uncertainBase: Schema<string, Record<never, never>, boolean> = child
	const uncertain = bindSchema(uncertainBase, { rule }, { type: 'base', arguments: [], descriptors: [] }).rule(base)
	expectTypeOf<typeof uncertain.async>().toEqualTypeOf<boolean>()
	expect(() => {
		// @ts-expect-error Indeterminate base capability cannot use synchronous validation.
		uncertain.validate('input')
	}).toThrow(/asynchronous/i)
	expect(sync.validate('input')).toEqual({ valid: true, value: 'input' })
	calls = 0
	expect(() => {
		// @ts-expect-error Async Schema arguments forbid synchronous validation.
		direct.validate('input')
	}).toThrow(/asynchronous/i)
	expect(() => {
		// @ts-expect-error Nested async Schema arguments forbid synchronous validation.
		nested.validate('input')
	}).toThrow(/asynchronous/i)
	expect(calls).toBe(0)
	expect(await direct.validateAsync('input')).toEqual({ valid: true, value: 'input' })
	expect(calls).toBe(1)
})

it('supports immediate results, promises, and conditional returns for an async Rule', async () => {
	const immediate = Rule.from({
		async: true,
		compile: () => (value) => ({ valid: true, value }),
	})
	const promised = Rule.from({
		async: true,
		compile: () => async (value) => ({ valid: true, value: await Promise.resolve(value) }),
	})
	const conditional = Rule.from({
		async: true,
		arguments: [Argument.boolean()],
		compile: (reject: boolean) => (value) =>
			reject
				? Promise.resolve({ valid: false as const, errors: [{ path: [], messages: ['Rejected'] }] })
				: { valid: true as const, value },
	})

	const compiled = bindSchema(
		base,
		{ immediate, promised, conditional },
		{ type: 'base', arguments: [], descriptors: [] },
	)
	const immediateSchema = compiled.immediate()
	const promisedSchema = compiled.promised()
	const conditionalSchema = compiled.conditional(true)
	expect(immediateSchema.async).toBe(true)
	expect(promisedSchema.async).toBe(true)
	expect(conditionalSchema.async).toBe(true)
	expect(await immediateSchema.validateAsync('input')).toEqual({ valid: true, value: 'input' })
	expect(await promisedSchema.validateAsync('input')).toEqual({ valid: true, value: 'input' })
	expect(await conditionalSchema.validateAsync('input')).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['Rejected'] }],
	})
	expectTypeOf<typeof conditionalSchema.async>().toEqualTypeOf<true>()
})

it('rejects undeclared async validators while retaining synchronous inference', () => {
	// @ts-expect-error An async function needs async: true.
	Rule.from({ compile: () => async (value) => ({ valid: true, value: await Promise.resolve(value) }) })
	// @ts-expect-error A Promise return needs async: true.
	Rule.from({ compile: () => (value) => Promise.resolve({ valid: true as const, value }) })
	// @ts-expect-error Conditional Promise returns need async: true.
	Rule.from({
		arguments: [Argument.boolean()],
		compile: (conditional: boolean) => (value) =>
			conditional ? Promise.resolve({ valid: true as const, value }) : { valid: true as const, value },
	})

	const sync = Rule.from({ compile: () => (value) => ({ valid: true, value }) })
	const syncSchema = bindSchema(base, { sync }, { type: 'base', arguments: [], descriptors: [] }).sync()
	expectTypeOf<typeof syncSchema.async>().toEqualTypeOf<false>()
	expect(syncSchema.async).toBe(false)
})

it('refuses sync execution before async Rule I/O and reads the file once asynchronously', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'gorchestra-async-rule-'))
	const path = join(directory, 'blocked.txt')
	await writeFile(path, 'admin\n')
	let reads = 0
	const blocked = Rule.from({
		async: true,
		arguments: [Argument.string()],
		compile: (file: string) => async (value) => {
			reads += 1
			const names = (await readFile(file, 'utf8')).split('\n')
			return typeof value === 'string' && names.includes(value)
				? { valid: false, errors: [{ path: [], messages: ['Blocked'] }] }
				: { valid: true, value }
		},
	})
	const checked = bindSchema(base, { blocked }, { type: 'text', arguments: [], descriptors: [] }).blocked(path)

	try {
		expect(checked.async).toBe(true)
		expect(() => {
			// @ts-expect-error Known async Schemas reject synchronous validation.
			checked.validate('admin')
		}).toThrow(/asynchronous/i)
		expect(reads).toBe(0)
		expect(await checked.validateAsync('admin')).toEqual({
			valid: false,
			errors: [{ path: [], messages: ['Blocked'] }],
		})
		expect(await checked.validateAsync('guest')).toEqual({ valid: true, value: 'guest' })
		expect(reads).toBe(2)
	} finally {
		await rm(directory, { recursive: true, force: true })
	}
})

it('propagates async Type and Rule successful output values', async () => {
	const input = { name: 'original' }
	const transformed = Rule.from({
		async: true,
		compile: () => async (_value) => ({ valid: true, value: await Promise.resolve({ name: 'transformed' }) }),
	})
	const source = Schema.from<typeof input>('source', () => ({ valid: true, value: input }))
	const schema = bindSchema(source, { transformed }, { type: 'record', arguments: [], descriptors: [] }).transformed()

	const result = await schema.validateAsync(input)
	expect(result).toEqual({ valid: true, value: { name: 'transformed' } })
	if (result.valid) expect(result.value).not.toBe(input)
})

it('keeps statically synchronous bases sync while promotion blocks execution before side effects', () => {
	let calls = 0
	const invalid = Rule.from({
		async: true,
		compile: () => (value) => {
			calls += 1
			return Promise.resolve({ valid: true as const, value })
		},
	})
	const baseline = Schema.from<unknown>('baseline', () => ({ valid: true, value: undefined }))
	const checked = bindSchema(baseline, { invalid }, { type: 'unknown', arguments: [], descriptors: [] }).invalid()

	expect(checked.async).toBe(true)
	expect(() => {
		// @ts-expect-error Known async Schemas reject synchronous validation.
		checked.validate('input')
	}).toThrow(/asynchronous/i)
	expect(calls).toBe(0)
})
