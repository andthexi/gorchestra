import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { MaybeString } from './arguments.fixtures.test.js'
import { Argument } from './arguments.js'
import { ArgumentValue } from './argumentValues.js'
import { Guarantee } from './guarantees.js'
import type { Acceptance, ProofCompiler } from './guarantees.js'
import { Language } from './languages.js'
import { Rule } from './rules.js'
import type { RuleDefinition } from './rules.js'
import type { Schema, SchemaDescription, SchemaFactory } from './schemas.js'
import { Type } from './types.js'
import type { UseDescription, UseFactory } from './uses.js'
import { assertPipe } from './utils.js'
import { ValidationError } from './validators.js'

const childType = Type.from<SchemaFactory<string, [], false>>({
	guarantee: Guarantee.none(),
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
		guarantee: Guarantee.none(),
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
		guarantee: Guarantee.none(),
		arguments: [Argument.number(), new MaybeString()],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const optional = Rule.from<UseFactory<string, [message?: string], false>>({
		guarantee: Guarantee.none(),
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
				bind: (value) => new ArgumentValue(value, (bound) => bound),
				restore: (value) => {
					restorations += 1
					return value
				},
			})
		}
	}
	const rule = Rule.from<UseFactory<string, [value: undefined], false>>({
		guarantee: Guarantee.none(),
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

it('permits omission without requiring acceptance of supplied undefined', () => {
	let restorations = 0
	class TextArgument extends Argument<string | undefined, string, true> {
		constructor() {
			super({
				type: 'custom-text',
				optional: true,
				metadata: {},
				kind: { type: 'primitive' },
				bind: (value) => new ArgumentValue(value, (bound) => assertPipe(v.string(), bound)),
				restore: (value) => {
					restorations += 1
					return assertPipe(v.string(), value)
				},
			})
		}
	}
	const rule = Rule.from<UseFactory<string, [prefix?: string], false>>({
		guarantee: Guarantee.none(),
		arguments: [new TextArgument()],
		async: false,
		compile:
			(prefix = 'default:') =>
			(value, ctx) =>
				ctx.valid(prefix + String(value)),
	})
	const language = Language.from({ types: {}, codecs: {} })
	const pipe = rule.restorePipe('text', language)
	expect(assertPipe(pipe, { type: 'text' }).arguments).toEqual([])
	expect(restorations).toBe(0)
	expect(rule.use('text')().describe()).toEqual({ type: 'text' })
	expect(() => assertPipe(pipe, { type: 'text', arguments: [undefined] })).toThrow()
	expect(restorations).toBe(1)
	expect(assertPipe(pipe, { type: 'text', arguments: ['prefix:'] }).arguments).toEqual(['prefix:'])
	expect(restorations).toBe(2)
	expect(rule.metadata({ label: 'Copied' }).describe().arguments?.[0]?.optional).toBe(true)
})

it('owns acceptance-compatible Rule knowledge with inferred arguments and preserves its identity in metadata', () => {
	type Authoring = UseFactory<string, [value: string, suffix?: string], false>
	const bindings: [value: string, suffix?: string][] = []
	let validationCompilations = 0
	const definition: RuleDefinition<Authoring> = {
		label: 'Original',
		arguments: [Argument.string(), new MaybeString()],
		async: false,
		compile: (value, suffix) => {
			validationCompilations += 1
			return (_input, ctx) => ctx.valid(value + (suffix ?? ''))
		},
		guarantee: Guarantee.finite((...args) => {
			bindings.push(args)
			return [args[0] + (args[1] ?? '')]
		}),
	}
	const guarantee = definition.guarantee
	const rule = Rule.from<Authoring>(definition)
	const copy = rule.metadata({ label: 'Copy' }).metadata({ description: 'Bound constant' })
	definition.guarantee = Guarantee.none()
	expectTypeOf<typeof copy>().toEqualTypeOf<Rule<Authoring>>()
	expectTypeOf<typeof rule.guarantee>().toEqualTypeOf<
		Guarantee<ProofCompiler<[value: string, suffix?: string], Acceptance<unknown>>>
	>()
	expect(copy).not.toBe(rule)
	expect(rule.guarantee).toBe(guarantee)
	expect(copy.guarantee).toBe(guarantee)
	expect(bindings).toEqual([])
	expect(validationCompilations).toBe(0)
	expect(copy.describe()).toEqual({ ...rule.describe(), label: 'Copy', description: 'Bound constant' })
	expect(rule.describe().label).toBe('Original')
	expect('guarantee' in rule.describe()).toBe(false)
	expect('guarantee' in copy.describe()).toBe(false)
	const use = copy.use('constant')('hey')
	expect(use.describe()).toEqual({ type: 'constant', arguments: ['hey'] })
	expect(bindings).toEqual([['hey']])
	expect(validationCompilations).toBe(1)
})

it('preserves explicit None knowledge across Rule metadata copies', () => {
	const none = Guarantee.none()
	let validationCompilations = 0
	const rule = Rule.from<UseFactory<string, [], false>>({
		guarantee: none,
		arguments: [],
		async: false,
		compile: () => {
			validationCompilations += 1
			return (value, ctx) => ctx.valid(String(value))
		},
	})
	const copy = rule.metadata({ label: 'Copy' })
	expect(rule.guarantee).toBe(none)
	expect(copy.guarantee).toBe(none)
	expect(validationCompilations).toBe(0)
	expect(copy.use('text')().assert(42)).toBe('42')
	expect(validationCompilations).toBe(1)
	expect(copy.describe()).toEqual({ label: 'Copy' })
})

it('retains supplied argument indexes and child paths without invoking the compiler', () => {
	let compilations = 0
	const indexed = Rule.from<
		UseFactory<string, [text: string, count: number, entries: readonly Record<string, number>[]], false>
	>({
		guarantee: Guarantee.none(),
		arguments: [Argument.string(), Argument.number(), Argument.list(Argument.record(Argument.number()))],
		async: false,
		compile: () => {
			compilations += 1
			return (value, ctx) => ctx.valid(String(value))
		},
	})
	const indexedLanguage = Language.from({ types: {}, codecs: {} })
	for (const { arguments: args, path, message } of [
		{ arguments: [3, 2, []], path: ['arguments', '0'], message: 'string' },
		{ arguments: ['ok', 'bad', []], path: ['arguments', '1'], message: 'number' },
		{ arguments: ['ok', 2, [{ child: 'bad' }]], path: ['arguments', '2', '0', 'child'], message: 'number' },
	]) {
		const restore = () =>
			assertPipe(indexed.restorePipe('indexed', indexedLanguage), { type: 'indexed', arguments: args })
		expect(restore).toThrow(ValidationError)
		expect(restore).toThrow(
			expect.objectContaining({
				errors: [{ path, messages: expect.arrayContaining([expect.stringContaining(message)]) as unknown }],
			}),
		)
	}
	expect(compilations).toBe(0)
})
