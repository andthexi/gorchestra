import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { MaybeList, MaybeSchema } from './arguments.fixtures.test.js'
import { Argument } from './arguments.js'
import type { ArgumentLanguage } from './arguments.js'
import { ArgumentValue } from './argumentValues.js'
import { Guarantee } from './guarantees.js'
import { Language } from './languages.js'
import type { Schema, SchemaDescription, SchemaFactory } from './schemas.js'
import { Type } from './types.js'
import { assertPipe } from './utils.js'
import { ValidationError } from './validators.js'

const childType = Type.from<SchemaFactory<string, [], false>>({
	guarantee: Guarantee.none(),
	arguments: [],
	async: false,
	compile: () => (value, ctx) => ctx.valid(String(value)),
})
const child = childType.use('child')()
// Keep omission defaulting out of these restoration fixtures.
const childRecipe: SchemaDescription = { type: 'child', arguments: [] }

class ObservedLanguage extends Language<{ child: typeof childType }, Record<never, never>> {
	readonly received: SchemaDescription[] = []
	readonly restored: Schema<unknown, Record<never, never>, boolean>[] = []
	readonly errors: unknown[] = []
	constructor(type = childType) {
		super({ child: type }, {})
	}
	override restore(recipe: SchemaDescription) {
		this.received.push(recipe)
		try {
			const schema = super.restore(recipe)
			this.restored.push(schema)
			return schema
		} catch (error) {
			this.errors.push(error)
			throw error
		}
	}
}

it('delegates Schema recipes to the supplied Language and returns its restored instance', () => {
	const language = new ObservedLanguage()
	const argument = Argument.schema<string>()
	expectTypeOf<typeof argument.restore>().parameters.toEqualTypeOf<[SchemaDescription, ArgumentLanguage]>()
	const restored = argument.restore(childRecipe, language)

	expect(language.received).toHaveLength(1)
	expect(language.received[0]).toBe(childRecipe)
	expect(restored).toBe(language.restored[0])
	expect(restored).not.toBe(child)
	expect(restored.describe()).toEqual(child.describe())
	expect(restored.validate('value')).toEqual({ valid: true, value: 'value' })
})

it('preserves optional undefined values without invoking Language restoration', () => {
	const language = new ObservedLanguage()
	const argument = new MaybeSchema<string>(true)

	expect(argument.restore(undefined, language)).toBeUndefined()
	expect(language.received).toHaveLength(0)
	expect(argument.restore(childRecipe, language)).toBe(language.restored[0])
	expect(language.received).toHaveLength(1)
})

it('composes nested restoration through optional, list, record, and Schema arguments', () => {
	const language = new ObservedLanguage()
	const argument = new MaybeList(Argument.record(new MaybeSchema<string>(true)))
	const recipe = [{ present: childRecipe, missing: undefined }]
	const restored = argument.restore(recipe, language)

	expect(restored?.[0]?.present).toBe(language.restored[0])
	expect(restored?.[0]).toHaveProperty('missing', undefined)
	expect(argument.value(restored).describe()).toEqual([{ present: child.describe(), missing: undefined }])
	expect(language.received).toHaveLength(1)
})

it('rejects invalid containers before invoking child Schema restoration', () => {
	const language = new ObservedLanguage()

	expect(() =>
		Argument.list(Argument.schema()).restore(3 as unknown as readonly SchemaDescription[], language),
	).toThrow()
	expect(() =>
		Argument.record(Argument.schema()).restore([] as unknown as Record<string, SchemaDescription>, language),
	).toThrow()
	expect(language.received).toHaveLength(0)
})

it('propagates Language restoration failures without retrying', () => {
	const failure = new Error('Schema restoration failed')
	const broken = Type.from<SchemaFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => {
			throw failure
		},
	})
	const language = new ObservedLanguage(broken)
	let thrown: unknown
	try {
		Argument.schema().restore(childRecipe, language)
	} catch (error) {
		thrown = error
	}

	expect(thrown).toBeInstanceOf(ValidationError)
	expect(thrown).toBe(language.errors[0])
	expect(thrown).toEqual(
		expect.objectContaining({
			errors: expect.arrayContaining([expect.objectContaining({ messages: [failure.message] })]) as unknown,
		}),
	)
	expect(language.received).toHaveLength(1)
})

it('forwards the same Language through custom Arguments and composites', () => {
	const received: ArgumentLanguage[] = []
	class RecordedSchema extends Argument<typeof child | undefined, SchemaDescription | undefined, true> {
		constructor() {
			super({
				type: 'recorded-schema',
				optional: true,
				metadata: {},
				kind: { type: 'primitive' },
				bind: (value) =>
					new ArgumentValue(value, (bound) => (bound === undefined ? undefined : bound.describe())),
				restore: (value, language) => {
					if (value === undefined) return undefined
					received.push(language)
					// Custom restoration may use Language properties beyond restore().
					expect(language.describe().types).toHaveProperty('child')
					return language.restore(value) as typeof child
				},
			})
		}
	}
	const primitive = new RecordedSchema()
	const optional = primitive
	const record = Argument.record(optional)
	const list = Argument.list(record)
	expect(list.optional).toBe(false)
	const nested = new MaybeList(record)
	const language = new ObservedLanguage()
	const recipe = [{ first: childRecipe, missing: undefined, second: childRecipe }]
	type Entries = Record<string, SchemaDescription | undefined>

	expectTypeOf<typeof primitive.restore>().parameters.toEqualTypeOf<
		[SchemaDescription | undefined, ArgumentLanguage]
	>()
	expectTypeOf<typeof primitive.optional>().toEqualTypeOf<true>()
	expectTypeOf<typeof optional.restore>().parameters.toEqualTypeOf<
		[SchemaDescription | undefined, ArgumentLanguage]
	>()
	expectTypeOf<typeof record.restore>().parameters.toEqualTypeOf<[Entries, ArgumentLanguage]>()
	expectTypeOf<typeof list.restore>().parameters.toEqualTypeOf<[readonly Entries[], ArgumentLanguage]>()
	expectTypeOf<typeof nested.restore>().parameters.toEqualTypeOf<[readonly Entries[] | undefined, ArgumentLanguage]>()
	expect(primitive.restore(childRecipe, language)).toBe(language.restored[0])
	const restored = nested.restore(recipe, language)
	expect(restored?.[0]?.first).toBe(language.restored[1])
	expect(restored?.[0]?.second).toBe(language.restored[2])
	expect(restored?.[0]).toHaveProperty('missing', undefined)
	expect(nested.restore(undefined, language)).toBeUndefined()
	expect(received).toHaveLength(3)
	for (const receivedLanguage of received) expect(receivedLanguage).toBe(language)
})

it('propagates Language restoration failures through custom Arguments without retrying', () => {
	class RestoredSchema extends Argument<typeof child, SchemaDescription> {
		constructor() {
			super({
				type: 'restored-schema',
				optional: false,
				metadata: {},
				kind: { type: 'primitive' },
				bind: (value) => new ArgumentValue(value, (bound) => bound.describe()),
				restore: (value, language) => language.restore(value) as typeof child,
			})
		}
	}
	const failure = new Error('Schema restoration failed')
	const broken = Type.from<SchemaFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => {
			throw failure
		},
	})
	const language = new ObservedLanguage(broken)
	let thrown: unknown
	try {
		new RestoredSchema().restore(childRecipe, language)
	} catch (error) {
		thrown = error
	}

	expect(thrown).toBeInstanceOf(ValidationError)
	expect(thrown).toBe(language.errors[0])
	expect(thrown).toEqual(
		expect.objectContaining({
			errors: expect.arrayContaining([expect.objectContaining({ messages: [failure.message] })]) as unknown,
		}),
	)
	expect(language.received).toHaveLength(1)
})

it('supports custom primitive and single-child composite shapes', () => {
	type Encoded = { encoded: string }
	class EncodedText extends Argument<string, Encoded> {
		constructor() {
			super({
				type: 'encoded-text',
				optional: false,
				metadata: {},
				kind: { type: 'primitive' },
				bind: (value) => new ArgumentValue(value, (bound) => ({ encoded: bound })),
				restore: (value) => assertPipe(v.object({ encoded: v.string() }), value).encoded,
			})
		}
	}
	class WrappedText extends Argument<{ text: string }, { payload: Encoded }> {
		constructor(argument: Argument<string, Encoded>) {
			super({
				type: 'wrapped-text',
				optional: false,
				metadata: { label: 'Wrapped' },
				kind: { type: 'composite', argument },
				bind: (value) =>
					new ArgumentValue(value, (bound) => ({ payload: argument.value(bound.text).describe() })),
				restore: (value, language) => ({
					text: argument.restore(
						assertPipe(v.object({ payload: v.object({ encoded: v.string() }) }), value).payload,
						language,
					),
				}),
			})
		}
	}
	const primitive = new EncodedText()
	const composite = new WrappedText(primitive)
	const value = { text: 'hello' }
	const description = composite.value(value).describe()
	const language = new ObservedLanguage()

	expectTypeOf<typeof description>().toEqualTypeOf<{ payload: Encoded }>()
	expect(description).toEqual({ payload: { encoded: 'hello' } })
	expect(composite.restore(description, language)).toEqual(value)
	expect(language.received).toHaveLength(0)
	expect(composite.describe()).toEqual({
		type: 'wrapped-text',
		optional: false,
		label: 'Wrapped',
		kind: { type: 'composite', argument: { type: 'encoded-text', optional: false, kind: { type: 'primitive' } } },
	})
})

it('describes a present optional child and preserves undefined', () => {
	const argument = new MaybeSchema<string>(true)
	const present = argument.value(child)

	expect(present.value).toBe(child)
	expect(present.describe()).toEqual({ type: 'child' })
	expect(argument.value(undefined).describe()).toBeUndefined()
})

it('binds list items into a new container while preserving child identities', () => {
	const values = [child, child]
	const bound = Argument.list(Argument.schema<string>()).value(values)

	expect(bound.value).toEqual(values)
	expect(bound.value).not.toBe(values)
	expect(bound.value[0]).toBe(child)
	expect(bound.value[1]).toBe(child)
	expect(bound.describe()).toEqual([{ type: 'child' }, { type: 'child' }])
	expect(values[0]).toBe(child)
})

it('binds record values into a new container preserving keys, children, and undefined', () => {
	const values = { present: child, missing: undefined }
	const bound = Argument.record(new MaybeSchema<string>(true)).value(values)
	const description = bound.describe()

	expect(bound.value).toEqual(values)
	expect(bound.value).not.toBe(values)
	expect(bound.value.present).toBe(child)
	expect(Object.hasOwn(bound.value, 'missing')).toBe(true)
	expect(description).toEqual({ present: { type: 'child' }, missing: undefined })
	expect(description).toHaveProperty('missing')
	expect(values.present).toBe(child)
})

it('composes optional, list, record, and schema describers recursively', () => {
	const values = [{ nested: child }]
	const argument = new MaybeList(Argument.record(Argument.schema<string>()))
	const bound = argument.value(values)

	expect(bound.value).toBe(values)
	expect(bound.describe()).toEqual([{ nested: { type: 'child' } }])
})

it('describes primitive and recursive argument descriptors', () => {
	expect('description' in Argument.string()).toBe(false)
	expect(
		[
			Argument.string({ label: 'Text' }),
			Argument.number(),
			Argument.boolean(),
			Argument.schema(),
			Argument.list(Argument.string(), { optional: true }),
			Argument.record(Argument.number()),
		].map((argument) => argument.describe()),
	).toEqual([
		{ type: 'string', optional: false, label: 'Text', kind: { type: 'primitive' } },
		{ type: 'number', optional: false, kind: { type: 'primitive' } },
		{ type: 'boolean', optional: false, kind: { type: 'primitive' } },
		{ type: 'schema', optional: false, kind: { type: 'primitive' } },
		{
			type: 'list',
			optional: true,
			kind: { type: 'composite', argument: { type: 'string', optional: false, kind: { type: 'primitive' } } },
		},
		{
			type: 'record',
			optional: false,
			kind: { type: 'composite', argument: { type: 'number', optional: false, kind: { type: 'primitive' } } },
		},
	])
})

it('preserves nested description and restoration diagnostics as Schema errors', () => {
	const language = new ObservedLanguage()
	const argument = Argument.list(Argument.record(Argument.number()))
	const malformed = [{ child: 'bad' }] as unknown as readonly Record<string, number>[]
	for (const operation of [() => argument.value(malformed).describe(), () => argument.restore(malformed, language)]) {
		expect(operation).toThrow(ValidationError)
		expect(operation).toThrow(
			expect.objectContaining({
				errors: [
					{
						path: ['0', 'child'],
						messages: expect.arrayContaining([expect.stringContaining('number')]) as unknown,
					},
				],
			}),
		)
	}
})
