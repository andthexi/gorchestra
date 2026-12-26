import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { MaybeSchema, MaybeString } from './arguments.fixtures.test.js'
import { Argument } from './arguments.js'
import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import type { Acceptance, ProofCompiler } from './guarantees.js'
import { Language } from './languages.js'
import { Rule } from './rules.js'
import type { Schema, SchemaDescription, SchemaFactory } from './schemas.js'
import { Type } from './types.js'
import type { UseDescription, UseFactory } from './uses.js'
import { assertPipe } from './utils.js'
import { ValidationContext } from './validators.js'

const childType = Type.from<SchemaFactory<string, [], false>>({
	arguments: [],
	async: false,
	compile: () => (value, ctx) => ctx.valid(String(value)),
})
const child: Schema<string, Record<never, never>, false> = childType.use('child')()

class ChildLanguage extends Language<{ child: typeof childType }, Record<never, never>> {
	readonly received: SchemaDescription[] = []
	readonly restored: Schema<unknown, Record<never, never>, boolean>[] = []
	constructor() {
		super({ child: childType }, {})
	}
	override restore(recipe: SchemaDescription) {
		this.received.push(recipe)
		const schema = super.restore(recipe)
		this.restored.push(schema)
		return schema
	}
}

it('rejects invalid argument counts before restoring child Schemas', () => {
	const rule = Rule.from<UseFactory<string, [child: typeof child, minimum: number, message?: string], false>>({
		arguments: [Argument.schema<string>(), Argument.number(), new MaybeString()],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const language = new ChildLanguage()
	const childRecipe = { ...child.describe(), arguments: [] }
	const pipe = rule.restorePipe('rule', language)

	expect(() => assertPipe(pipe, { type: 'rule', arguments: [] })).toThrow(
		expect.objectContaining({
			errors: expect.arrayContaining([
				expect.objectContaining({ messages: ['Missing required Rule arguments'] }),
			]) as unknown,
		}),
	)
	expect(() => assertPipe(pipe, { type: 'rule', arguments: [childRecipe] })).toThrow(
		expect.objectContaining({
			errors: expect.arrayContaining([
				expect.objectContaining({ messages: ['Missing required Rule arguments'] }),
			]) as unknown,
		}),
	)
	expect(() => assertPipe(pipe, { type: 'rule', arguments: [childRecipe, 3, undefined, 'extra'] })).toThrow(
		expect.objectContaining({
			errors: expect.arrayContaining([
				expect.objectContaining({ messages: ['Too many Rule arguments'] }),
			]) as unknown,
		}),
	)
	expect(language.received).toHaveLength(0)
	const restored = assertPipe(pipe, { type: 'rule', arguments: [childRecipe, 3] })
	expectTypeOf<typeof restored>().toEqualTypeOf<UseDescription>()
	expect(restored.arguments?.[0]).toBe(language.restored[0])
	expect(restored.arguments?.[1]).toBe(3)
	expect(language.received).toHaveLength(1)
})

it('validates supplied values and sparse entries while preserving optional omission', () => {
	const required = Rule.from<UseFactory<string, [minimum: number, message?: string], false>>({
		arguments: [Argument.number(), new MaybeString()],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const optional = Rule.from<UseFactory<string, [message?: string], false>>({
		arguments: [new MaybeString()],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const language = Language.from({ types: {}, codecs: {} })
	const requiredPipe = required.restorePipe('required', language)
	const optionalPipe = optional.restorePipe('optional', language)

	expect(() => assertPipe(requiredPipe, { type: 'required', arguments: ['3'] })).toThrow()
	expect(() => assertPipe(requiredPipe, { type: 'required', arguments: [3, 4] })).toThrow()
	expect(() => assertPipe(requiredPipe, { type: 'required', arguments: new Array<unknown>(1) })).toThrow()
	expect(assertPipe(optionalPipe, { type: 'optional', arguments: [] }).arguments).toEqual([])
	const explicit = assertPipe(optionalPipe, { type: 'optional', arguments: [undefined] }).arguments!
	expect(explicit).toEqual([undefined])
	expect(0 in explicit).toBe(true)
})

it('does not infer omission from an Argument name or undefined value type', () => {
	let restorations = 0
	class UndefinedArgument extends Argument<undefined, undefined> {
		constructor() {
			super({
				type: 'optional',
				optional: false,
				metadata: {},
				kind: { type: 'primitive' },
				describe: (value) => value,
				restore: (value) => {
					restorations += 1
					return value
				},
			})
		}
	}
	const rule = Rule.from<UseFactory<string, [value: undefined], false>>({
		arguments: [new UndefinedArgument()],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const language = Language.from({ types: {}, codecs: {} })
	const pipe = rule.restorePipe('rule', language)

	expect(() => assertPipe(pipe, { type: 'rule' })).toThrow()
	expect(restorations).toBe(0)
	expect(assertPipe(pipe, { type: 'rule', arguments: [undefined] }).arguments).toEqual([undefined])
	expect(restorations).toBe(1)
	expect(rule.metadata({ label: 'Copied' }).describe().arguments?.[0]?.optional).toBe(false)
})

it('permits omission without requiring acceptance of supplied undefined', async () => {
	let restorations = 0
	class TextArgument extends Argument<string | undefined, string, true> {
		constructor() {
			super({
				type: 'custom-text',
				optional: true,
				metadata: {},
				kind: { type: 'primitive' },
				describe: (value) => assertPipe(v.string(), value),
				restore: (value) => {
					restorations += 1
					return assertPipe(v.string(), value)
				},
			})
		}
	}
	const type = Type.from<SchemaFactory<string, [prefix?: string], false>>({
		arguments: [new TextArgument()],
		async: false,
		compile:
			(prefix = 'default:') =>
			(value, ctx) =>
				ctx.valid(prefix + String(value)),
	})
	const language = Language.from({ types: { text: type }, codecs: {} })
	const omitted = language.restore({ type: 'text' })

	expect(restorations).toBe(0)
	expect(omitted.describe()).toEqual({ type: 'text' })
	await expect(omitted.validateAsync('value')).resolves.toEqual({ valid: true, value: 'default:value' })
	expect(() => language.restore({ type: 'text', arguments: [undefined] })).toThrow()
	expect(restorations).toBe(1)
	const restored = language.restore({ type: 'text', arguments: ['prefix:'] })
	expect(restored.describe()).toEqual({ type: 'text', arguments: ['prefix:'] })
	expect(restorations).toBe(2)
	expect(type.metadata({ label: 'Copied' }).describe().arguments?.[0]?.optional).toBe(true)
})

it('inherits nested argument restoration through Type metadata copies without compiling', () => {
	type Entries = readonly Record<string, typeof child | undefined>[]
	let compilations = 0
	const type = Type.from<SchemaFactory<string, [entries: Entries], false>>({
		arguments: [Argument.list(Argument.record(new MaybeSchema<string>(true)))],
		async: false,
		compile: (entries) => {
			compilations += 1
			return (value, ctx) => ctx.valid(`${entries.length}:${String(value)}`)
		},
	})
	const copy = type.metadata({ label: 'Copied' })
	const childRecipe = { ...child.describe(), arguments: [] }
	const supplied = [[{ present: childRecipe, missing: undefined }]]
	const language = new ChildLanguage()
	const restoredRecipe = assertPipe(copy.restorePipe('entries', language), { type: 'entries', arguments: supplied })
	expect(language.received[0]).toBe(childRecipe)
	expect(language.received).toHaveLength(1)
	const restored = restoredRecipe.arguments!

	expectTypeOf<typeof restoredRecipe>().toEqualTypeOf<SchemaDescription>()
	expect(restored).toEqual([[{ present: language.restored[0], missing: undefined }]])
	expect((restored[0] as Entries)[0]?.present).toBe(language.restored[0])
	expect(restored).not.toBe(supplied)
	expect(restored[0]).not.toBe(supplied[0])
	expect(compilations).toBe(0)
	const schema = copy.use('entries')(restored[0] as Entries)
	expect(compilations).toBe(1)
	expect(schema.describe().arguments).toEqual([[{ present: child.describe(), missing: undefined }]])
	expect(schema.validate('value')).toEqual({ valid: true, value: '1:value' })
})

it('owns acceptance-compatible Rule knowledge with inferred arguments and preserves its identity in metadata', () => {
	const bindings: [value: string, suffix?: string][] = []
	const rule = Rule.from<UseFactory<string, [value: string, suffix?: string], false>>({
		label: 'Original',
		arguments: [Argument.string(), new MaybeString()],
		async: false,
		compile: (value, suffix) => (_input, ctx) => ctx.valid(value + (suffix ?? '')),
		guarantee: Guarantee.finite((...args) => {
			bindings.push(args)
			return [args[0] + (args[1] ?? '')]
		}),
	})
	const copy = rule.metadata({ label: 'Copy' }).metadata({ description: 'Bound constant' })
	const ctx = new ExecutionContext(false)
	expectTypeOf<typeof rule.guarantee>().toEqualTypeOf<
		Guarantee<ProofCompiler<[value: string, suffix?: string], Acceptance<unknown>>> | undefined
	>()
	expect(copy.guarantee).toBe(rule.guarantee)
	expect(bindings).toEqual([])
	expect(copy.describe()).toEqual({ ...rule.describe(), label: 'Copy', description: 'Bound constant' })
	expect('guarantee' in copy.describe()).toBe(false)
	const use = copy.use('constant')('hey')
	expect(use.assert('ignored')).toBe('hey')
	expect('guarantee' in use).toBe(false)
	expect(bindings).toEqual([['hey']])
	expect(copy.guarantee?.compile('hey')((value) => value === 'hey', ctx)).toBe(true)
	expect(copy.guarantee?.compile('hey', undefined)((value) => value === 'hey', ctx)).toBe(true)
	expect(copy.guarantee?.compile('hey', '!')((value) => value === 'hey', ctx)).toBe(false)
	expect(bindings).toEqual([['hey'], ['hey'], ['hey', undefined], ['hey', '!']])
	expect(copy.compile('hey')('ignored', new ValidationContext(false))).toEqual({ valid: true, value: 'hey' })
})

it('preserves absent Rule knowledge without inventing a proof or changing validation', () => {
	const rule = Rule.from<UseFactory<string, [], false>>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const copy = rule.metadata({ label: 'Copy' })
	expect(rule.guarantee).toBeUndefined()
	expect(copy.guarantee).toBeUndefined()
	expect(copy.use('text')().assert(42)).toBe('42')
	expect(copy.describe()).toEqual({ label: 'Copy' })
})
