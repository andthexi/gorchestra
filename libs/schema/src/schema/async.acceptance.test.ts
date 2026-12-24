import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Language } from '../language/index.js'
import { Rule } from '../rule/index.js'
import type { Validator } from '../shared.js'
import { Type } from '../type/index.js'
import { Schema } from './index.js'
import type { AuthoredSchema } from './types.js'

it('retains applied capability, metadata, ordered failures, and restored async behavior', async () => {
	const calls: string[] = []
	const asyncRule = Rule.from({
		async: true,
		arguments: [Argument.string(), Argument.optional(Argument.string())],
		compile: (name: string, message?: string) => async (_value) => {
			await Promise.resolve()
			calls.push(name)
			return { valid: false, errors: [{ path: ['field'], messages: [message ?? name, name] }] }
		},
	})
	const syncRule = Rule.from({ compile: () => (value) => ({ valid: true, value }) })
	type Rules = { check: typeof asyncRule; sync: typeof syncRule }
	type Text = () => AuthoredSchema<string, Rules>
	const text = Type.from<Text, Rules>({
		rules: { check: asyncRule, sync: syncRule },
		compile: (): Validator<string> => (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['text'] }] },
	})
	const language = Language.from({ types: { text }, codecs: {} })
	const s = language.compile()
	const available = s.text()
	const checked = available.check('first').check('second', 'custom').sync().metadata({ label: 'Checked' })
	expectTypeOf<typeof available.async>().toEqualTypeOf<false>()
	expectTypeOf<typeof checked.async>().toEqualTypeOf<true>()
	expect(available.validate('ok')).toEqual({ valid: true, value: 'ok' })
	expect(() => {
		// @ts-expect-error Known async Schemas reject synchronous validation.
		checked.validate('ok')
	}).toThrow(/asynchronous/i)
	expect(calls).toEqual([])
	expect(await checked.validateAsync('ok')).toEqual({
		valid: false,
		errors: [{ path: ['field'], messages: ['first', 'first', 'custom', 'second'] }],
	})
	expect(calls).toEqual(['first', 'second'])
	calls.length = 0
	expect(await checked.validateAsync(1)).toEqual({ valid: false, errors: [{ path: [], messages: ['text'] }] })
	expect(calls).toEqual([])
	const restored = language.restore(checked.describe())
	expect(restored.async).toBe(true)
	expect(restored.describe()).toEqual(checked.describe())
	expect(await restored.validateAsync('ok')).toEqual(await checked.validateAsync('ok'))
})

it('propagates original throws and rejections and never retries validators', async () => {
	const thrown = new Error('original')
	let calls = 0
	const rejecting = Schema.from<string, true>(
		'rejecting',
		() => {
			calls += 1
			return Promise.reject(thrown)
		},
		true,
	)
	await expect(rejecting.validateAsync('value')).rejects.toBe(thrown)
	expect(calls).toBe(1)
	const throwing = Schema.from<string, true>(
		'throwing',
		() => {
			throw thrown
		},
		true,
	)
	await expect(throwing.validateAsync('value')).rejects.toBe(thrown)
	const dishonest = Schema.from<string>('dishonest', (() => {
		calls += 1
		return Promise.resolve({ valid: true, value: 'x' })
	}) as never)
	expect(() => dishonest.validate('value')).toThrow(/thenable/)
	expect(calls).toBe(2)
	await expect(dishonest.validateAsync('value')).rejects.toThrow(/thenable/)
	expect(calls).toBe(3)
	const promise = Promise.resolve({ valid: true as const, value: 'value' })
	const thenable = Schema.from<string, true>('thenable', () => ({ then: promise.then.bind(promise) }), true)
	expect(await thenable.validateAsync('value')).toEqual({ valid: true, value: 'value' })
})

it('discovers Schema children through list, record, and optional descriptors without running them', async () => {
	let calls = 0
	const child = Schema.from<string, true>(
		'child',
		() => {
			calls += 1
			return { valid: true, value: 'ok' }
		},
		true,
	)
	type Inspect = (
		children: Record<string, readonly Schema<unknown, unknown, boolean>[]>,
		optional?: Schema<unknown, unknown, boolean>,
	) => Schema<string, unknown, boolean>
	const inspect = Type.from<Inspect>({
		arguments: [Argument.record(Argument.list(Argument.schema())), Argument.optional(Argument.schema())],
		compile: () => () => ({ valid: true, value: 'ok' }),
	})
	const s = Language.from({ types: { inspect }, codecs: {} }).compile()
	const nested = s.inspect({ nested: [child] })
	const optional = s.inspect({}, child)
	expect(nested.async).toBe(true)
	expect(optional.async).toBe(true)
	expect(calls).toBe(0)
	expect(() => {
		// @ts-expect-error The unknown complete capability cannot use the synchronous runner.
		nested.validate('value')
	}).toThrow(/asynchronous/)
	expect(calls).toBe(0)
	expect(await nested.validateAsync('value')).toEqual({ valid: true, value: 'ok' })
	expect(calls).toBe(0)
})

it('requires own async declarations for inferred Types and preserves synchronous compilation', async () => {
	const type = Type.from({
		async: true,
		compile: () => async (value) => ({ valid: true, value: await Promise.resolve(String(value)) }),
	})
	const s = Language.from({ types: { type }, codecs: {} }).compile()
	const schema = s.type()
	expectTypeOf<typeof schema.async>().toEqualTypeOf<true>()
	expect(schema).toBeInstanceOf(Schema)
	expect(await schema.validateAsync('ok')).toEqual({ valid: true, value: 'ok' })
	// @ts-expect-error An undeclared async Type callback is invalid.
	Type.from({ compile: () => async (value) => ({ valid: true, value: await Promise.resolve(value) }) })
	// @ts-expect-error Explicit async Schema construction requires a flag.
	Schema.from<string, true>('async', async () => ({ valid: true, value: await Promise.resolve('ok') }))
	const sync = Schema.from<string>('sync', () => ({ valid: true, value: 'ok' }))
	expect(sync.validate('value')).toEqual({ valid: true, value: 'ok' })
	expect(sync.validateAsync('value')).toBeInstanceOf(Promise)
})

it('declares a composite Type’s own async work independently of synchronous Schema children', async () => {
	let calls = 0
	type OwnAsync = <Value>(child: Schema<Value>) => Schema<Value, Record<never, never>, true>
	Type.from<OwnAsync>({
		// @ts-expect-error Exact-true authoring cannot understate its own capability with false.
		async: false,
		arguments: [Argument.schema()],
		compile: () => async (value) => ({ valid: true, value: await Promise.resolve(value) }),
	})
	// @ts-expect-error Exact-true authoring requires its own root async declaration.
	Type.from<OwnAsync>({
		arguments: [Argument.schema()],
		compile: () => async (value) => ({ valid: true, value: await Promise.resolve(value) }),
	})
	const type = Type.from<OwnAsync>({
		async: true,
		arguments: [Argument.schema()],
		compile:
			<Value>(child: Schema<Value>): Validator<Value, true> =>
			async (value, execution) => {
				calls += 1
				await Promise.resolve()
				return execution.run(child, value)
			},
	})
	const child = Schema.from<string>('child', (value) =>
		typeof value === 'string' ? { valid: true, value } : { valid: false, errors: [] },
	)
	const schema = Language.from({ types: { type }, codecs: {} }).compile().type(child)
	expectTypeOf<typeof schema.async>().toEqualTypeOf<true>()
	expect(() => {
		// @ts-expect-error Own async work forbids synchronous execution even with sync children.
		schema.validate('ok')
	}).toThrow(/asynchronous/)
	expect(calls).toBe(0)
	expect(await schema.validateAsync('ok')).toEqual({ valid: true, value: 'ok' })
	expect(calls).toBe(1)
})
