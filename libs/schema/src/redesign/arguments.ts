import { v } from 'valleyed'

import { ArgumentValue } from './argumentValues.js'
import { Schema, type RuleFactories } from './schemas.js'
import { type Metadata } from './utils.js'
import { Validator } from './validators.js'

export type ArgumentDescription = Metadata & {
	type: string
	kind:
		| {
				type: 'primitive'
		  }
		| {
				type: 'composite'
				argument: ArgumentDescription
		  }
}

type RestoreSchema = (description: unknown) => ReturnType<RuleFactories<unknown>[string]>

type ArgumentDefinition<Value, Nested> = {
	type: string
	metadata: Metadata
	kind:
		| {
				type: 'primitive'
				valueDescriptor: (value: Value) => unknown
				valueRestorer: (value: unknown, restoreSchema: RestoreSchema) => Value
		  }
		| {
				type: 'composite'
				argument: Argument<Nested>
				valueDescriptor: (value: Value, describeChild: (value: Nested) => unknown) => unknown
				valueRestorer: (value: unknown, restoreChild: (value: unknown) => Nested) => Value
		  }
}

export class Argument<Value, Nested = unknown> {
	declare readonly valueType: Value
	readonly #definition: ArgumentDefinition<Value, unknown>

	protected constructor(definition: ArgumentDefinition<Value, Nested>) {
		this.#definition = { ...definition, kind: { ...definition.kind } } as unknown as ArgumentDefinition<
			Value,
			unknown
		>
	}

	static string(metadata: Metadata = {}): Argument<string> {
		return new Argument({
			type: 'string',
			metadata,
			kind: {
				type: 'primitive',
				valueDescriptor: (value) => v.assert(v.string(), value),
				valueRestorer: (value) => v.assert(v.string(), value),
			},
		})
	}

	static number(metadata: Metadata = {}): Argument<number> {
		return new Argument({
			type: 'number',
			metadata,
			kind: {
				type: 'primitive',
				valueDescriptor: (value) => v.assert(v.number(), value),
				valueRestorer: (value) => v.assert(v.number(), value),
			},
		})
	}

	static boolean(metadata: Metadata = {}): Argument<boolean> {
		return new Argument({
			type: 'boolean',
			metadata,
			kind: {
				type: 'primitive',
				valueDescriptor: (value) => v.assert(v.boolean(), value),
				valueRestorer: (value) => v.assert(v.boolean(), value),
			},
		})
	}

	static schema<Value = unknown, Async extends boolean = false>(
		metadata: Metadata = {},
	): Argument<Schema<Value, Record<never, never>, Async>> {
		return new Argument({
			type: 'schema',
			metadata,
			kind: {
				type: 'primitive',
				valueDescriptor: (value) =>
					v
						.assert(
							v.instanceOf(Schema as unknown as new () => Schema<unknown, Record<never, never>, boolean>),
							value,
						)
						.describe(),
				valueRestorer: (value, restoreSchema) =>
					restoreSchema(value) as Schema<Value, Record<never, never>, Async>,
			},
		})
	}

	static optional<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Value | undefined> {
		return new Argument<Value | undefined, Value>({
			type: 'optional',
			metadata,
			kind: {
				type: 'composite',
				argument,
				valueDescriptor: (value, describeChild) =>
					v.assert(v.optional(v.any<Value>().pipe(describeChild)), value),
				valueRestorer: (value, restoreChild) => v.assert(v.optional(v.any<Value>().pipe(restoreChild)), value),
			},
		})
	}

	static record<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument<Record<string, Value>, Value>({
			type: 'record',
			metadata,
			kind: {
				type: 'composite',
				argument,
				valueDescriptor: (value, describeChild) =>
					v.assert(v.record(v.string(), v.any<Value>().pipe(describeChild)), value),
				valueRestorer: (value, restoreChild) =>
					v.assert(v.record(v.string(), v.any<Value>().pipe(restoreChild)), value),
			},
		})
	}

	static list<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<readonly Value[]> {
		return new Argument<readonly Value[], Value>({
			type: 'list',
			metadata,
			kind: {
				type: 'composite',
				argument,
				valueDescriptor: (value, describeChild) => v.assert(v.array(v.any<Value>().pipe(describeChild)), value),
				valueRestorer: (value, restoreChild) => v.assert(v.array(v.any<Value>().pipe(restoreChild)), value),
			},
		})
	}

	value(value: Value): ArgumentValue<Value> {
		return new ArgumentValue(value, (value) => {
			const { kind } = this.#definition
			switch (kind.type) {
				case 'primitive':
					return kind.valueDescriptor(value)
				case 'composite':
					return kind.valueDescriptor(value, (value) => kind.argument.value(value).describe())
				default:
					throw new Error('Invalid Argument kind')
			}
		})
	}

	restore(describedValue: unknown, restoreSchema: RestoreSchema): Value {
		const { kind } = this.#definition
		switch (kind.type) {
			case 'primitive':
				return kind.valueRestorer(describedValue, restoreSchema)
			case 'composite':
				return kind.valueRestorer(describedValue, (value) => kind.argument.restore(value, restoreSchema))
			default:
				throw new Error('Invalid Argument kind')
		}
	}

	describe(): ArgumentDescription {
		const { type, kind, metadata } = this.#definition
		switch (kind.type) {
			case 'primitive':
				return { ...metadata, type, kind: { type: 'primitive' }, ...metadata }
			case 'composite':
				return { ...metadata, type, kind: { type: 'composite', argument: kind.argument.describe() } }
			default:
				throw new Error('Invalid Argument kind')
		}
	}
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const child = Schema.from({
		type: 'child',
		validator: new Validator<string, [], false>(() => (value, ctx) => ctx.valid(String(value)), false),
		arguments: [],
		rules: {},
	})

	it('restores primitive values without coercion or normalization', () => {
		const restoreSchema = () => {
			throw new Error('Unexpected Schema restoration')
		}

		expect(Argument.string().restore(' unchanged ', restoreSchema)).toBe(' unchanged ')
		expect(Argument.number().restore(3.5, restoreSchema)).toBe(3.5)
		expect(Argument.boolean().restore(false, restoreSchema)).toBe(false)
		expect(() => Argument.string().restore(3, restoreSchema)).toThrow()
		expect(() => Argument.number().restore('3', restoreSchema)).toThrow()
		expect(() => Argument.boolean().restore(0, restoreSchema)).toThrow()
	})

	it('delegates Schema recipes to the supplied restorer and returns its instance', () => {
		const recipe = child.describe()
		let received: unknown
		const restored = Argument.schema<string>().restore(recipe, (value) => {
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

	it('restores list items and record entries into new containers', () => {
		const restoreSchema = () => {
			throw new Error('Unexpected Schema restoration')
		}
		const values = [3, 5]
		const entries = { first: 3, second: 5 }
		const list = Argument.list(Argument.number()).restore(values, restoreSchema)
		const record = Argument.record(Argument.number()).restore(entries, restoreSchema)

		expect(list).toEqual(values)
		expect(list).not.toBe(values)
		expect(record).toEqual(entries)
		expect(record).not.toBe(entries)
		expect(() => Argument.list(Argument.number()).restore(['3'], restoreSchema)).toThrow()
		expect(() => Argument.record(Argument.number()).restore({ first: '3' }, restoreSchema)).toThrow()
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

	it('supports custom primitive and single-child composite shapes', () => {
		class EncodedText extends Argument<string> {
			constructor() {
				super({
					type: 'encoded-text',
					metadata: {},
					kind: {
						type: 'primitive',
						valueDescriptor: (value) => ({ encoded: value }),
						valueRestorer: (value) => v.assert(v.object({ encoded: v.string() }), value).encoded,
					},
				})
			}
		}
		class WrappedText extends Argument<{ text: string }, string> {
			constructor(argument: Argument<string>) {
				super({
					type: 'wrapped-text',
					metadata: { label: 'Wrapped' },
					kind: {
						type: 'composite',
						argument,
						valueDescriptor: (value, describeChild) => ({ payload: describeChild(value.text) }),
						valueRestorer: (value, restoreChild) => ({
							text: restoreChild(v.assert(v.object({ payload: v.any<unknown>() }), value).payload),
						}),
					},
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

	it('returns fresh descriptions without exposing child instances or callbacks', () => {
		const argument = Argument.list(Argument.string({ label: 'Child' }))
		const description = argument.describe()
		if (description.kind.type !== 'composite') throw new Error('Expected composite description')
		description.kind.argument.type = 'changed'

		expect(argument.describe()).toEqual({
			type: 'list',
			kind: { type: 'composite', argument: { type: 'string', label: 'Child', kind: { type: 'primitive' } } },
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
}
