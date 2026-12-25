import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from './arguments.js'
import { Schema } from './schemas.js'
import { Validator } from './validators.js'

type RestoreSchema = Parameters<Argument<unknown>['restore']>[1]

const child = Schema.from({
	type: 'child',
	validator: new Validator<string, [], false>(() => (value, ctx) => ctx.valid(String(value)), false),
	arguments: [],
	rules: {},
})

it('delegates Schema recipes to the supplied restorer and returns its instance', () => {
	const recipe = child.describe()
	const argument = Argument.schema<string>()
	expectTypeOf<typeof argument.restore>().parameters.toEqualTypeOf<[unknown, RestoreSchema]>()
	let received: unknown
	const restored = argument.restore(recipe, (value) => {
		received = value
		return child
	})

	expect(received).toBe(recipe)
	expect(restored).toBe(child)
})

it('preserves optional undefined values without invoking the Schema restorer', () => {
	let calls = 0
	const restoreSchema = () => {
		calls += 1
		return child
	}
	const argument = Argument.optional(Argument.schema<string>())

	expect(argument.restore(undefined, restoreSchema)).toBeUndefined()
	expect(calls).toBe(0)
	expect(argument.restore(child.describe(), restoreSchema)).toBe(child)
	expect(calls).toBe(1)
})

it('composes nested restoration through optional, list, record, and Schema arguments', () => {
	const argument = Argument.optional(Argument.list(Argument.record(Argument.optional(Argument.schema<string>()))))
	const recipe = [{ present: child.describe(), missing: undefined }]
	const restored = argument.restore(recipe, () => child)

	expect(restored).toEqual([{ present: child, missing: undefined }])
	expect(restored?.[0]).toHaveProperty('missing')
	expect(argument.value(restored).describe()).toEqual(recipe)
})

it('rejects invalid containers before invoking child Schema restoration', () => {
	let calls = 0
	const restoreSchema = () => {
		calls += 1
		return child
	}

	expect(() => Argument.list(Argument.schema()).restore(3, restoreSchema)).toThrow()
	expect(() => Argument.record(Argument.schema()).restore([], restoreSchema)).toThrow()
	expect(calls).toBe(0)
})

it('propagates Schema restorer failures without retrying', () => {
	const failure = new Error('Schema restoration failed')
	let calls = 0

	expect(() =>
		Argument.schema().restore(child.describe(), () => {
			calls += 1
			throw failure
		}),
	).toThrow(failure)
	expect(calls).toBe(1)
})

it('forwards the same Schema restorer through custom Arguments and composites', () => {
	const received: RestoreSchema[] = []
	class RecordedSchema extends Argument<typeof child> {
		constructor() {
			super({
				type: 'recorded-schema',
				metadata: {},
				kind: { type: 'primitive' },
				describe: (value) => value.describe(),
				restore: (value, restoreSchema) => {
					received.push(restoreSchema)
					return restoreSchema(value) as typeof child
				},
			})
		}
	}
	const primitive = new RecordedSchema()
	const optional = Argument.optional(primitive)
	const record = Argument.record(optional)
	const list = Argument.list(record)
	const nested = Argument.optional(list)
	const restoreSchema: RestoreSchema = () => child
	const recipe = [{ first: child.describe(), missing: undefined, second: child.describe() }]

	expectTypeOf<typeof primitive.restore>().parameters.toEqualTypeOf<[unknown, RestoreSchema]>()
	expectTypeOf<typeof optional.restore>().parameters.toEqualTypeOf<[unknown, RestoreSchema]>()
	expectTypeOf<typeof record.restore>().parameters.toEqualTypeOf<[unknown, RestoreSchema]>()
	expectTypeOf<typeof list.restore>().parameters.toEqualTypeOf<[unknown, RestoreSchema]>()
	expectTypeOf<typeof nested.restore>().parameters.toEqualTypeOf<[unknown, RestoreSchema]>()
	expect(primitive.restore(child.describe(), restoreSchema)).toBe(child)
	expect(nested.restore(recipe, restoreSchema)).toEqual([{ first: child, missing: undefined, second: child }])
	expect(nested.restore(undefined, restoreSchema)).toBeUndefined()
	expect(received).toHaveLength(3)
	for (const receivedRestorer of received) expect(receivedRestorer).toBe(restoreSchema)
})

it('propagates Schema restorer failures through custom Arguments without retrying', () => {
	class RestoredSchema extends Argument<typeof child> {
		constructor() {
			super({
				type: 'restored-schema',
				metadata: {},
				kind: { type: 'primitive' },
				describe: (value) => value.describe(),
				restore: (value, restoreSchema) => restoreSchema(value) as typeof child,
			})
		}
	}
	const failure = new Error('Schema restoration failed')
	let calls = 0
	const restoreSchema: RestoreSchema = () => {
		calls += 1
		throw failure
	}

	expect(() => new RestoredSchema().restore(child.describe(), restoreSchema)).toThrow(failure)
	expect(calls).toBe(1)
})

it('supports custom primitive and single-child composite shapes', () => {
	class EncodedText extends Argument<string> {
		constructor() {
			super({
				type: 'encoded-text',
				metadata: {},
				kind: { type: 'primitive' },
				describe: (value) => ({ encoded: value }),
				restore: (value) => v.assert(v.object({ encoded: v.string() }), value).encoded,
			})
		}
	}
	class WrappedText extends Argument<{ text: string }> {
		constructor(argument: Argument<string>) {
			super({
				type: 'wrapped-text',
				metadata: { label: 'Wrapped' },
				kind: { type: 'composite', argument },
				describe: (value) => ({ payload: argument.value(value.text).describe() }),
				restore: (value, restoreSchema) => ({
					text: argument.restore(
						v.assert(v.object({ payload: v.any<unknown>() }), value).payload,
						restoreSchema,
					),
				}),
			})
		}
	}
	const primitive = new EncodedText()
	const composite = new WrappedText(primitive)
	const value = { text: 'hello' }
	const description = composite.value(value).describe()
	const restoreSchema = () => {
		throw new Error('Unexpected Schema restoration')
	}

	expect(description).toEqual({ payload: { encoded: 'hello' } })
	expect(composite.restore(description, restoreSchema)).toEqual(value)
	expect(composite.describe()).toEqual({
		type: 'wrapped-text',
		label: 'Wrapped',
		kind: { type: 'composite', argument: { type: 'encoded-text', kind: { type: 'primitive' } } },
	})
})

it('describes a present optional child and preserves undefined', () => {
	const argument = Argument.optional(Argument.schema<string>())
	const present = argument.value(child)

	expect(present.value).toBe(child)
	expect(present.describe()).toEqual({ type: 'child' })
	expect(argument.value(undefined).describe()).toBeUndefined()
})

it('describes each list item without replacing the raw value', () => {
	const values = [child, child]
	const bound = Argument.list(Argument.schema<string>()).value(values)

	expect(bound.value).toBe(values)
	expect(bound.describe()).toEqual([{ type: 'child' }, { type: 'child' }])
	expect(values[0]).toBe(child)
})

it('describes record values while preserving keys and optional undefined entries', () => {
	const values = { present: child, missing: undefined }
	const bound = Argument.record(Argument.optional(Argument.schema<string>())).value(values)
	const description = bound.describe()

	expect(bound.value).toBe(values)
	expect(description).toEqual({ present: { type: 'child' }, missing: undefined })
	expect(description).toHaveProperty('missing')
	expect(values.present).toBe(child)
})

it('composes optional, list, record, and schema describers recursively', () => {
	const values = [{ nested: child }]
	const argument = Argument.optional(Argument.list(Argument.record(Argument.schema<string>())))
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
			Argument.optional(Argument.list(Argument.string())),
			Argument.record(Argument.number()),
		].map((argument) => argument.describe()),
	).toEqual([
		{ type: 'string', label: 'Text', kind: { type: 'primitive' } },
		{ type: 'number', kind: { type: 'primitive' } },
		{ type: 'boolean', kind: { type: 'primitive' } },
		{ type: 'schema', kind: { type: 'primitive' } },
		{
			type: 'optional',
			kind: {
				type: 'composite',
				argument: {
					type: 'list',
					kind: { type: 'composite', argument: { type: 'string', kind: { type: 'primitive' } } },
				},
			},
		},
		{ type: 'record', kind: { type: 'composite', argument: { type: 'number', kind: { type: 'primitive' } } } },
	])
})
