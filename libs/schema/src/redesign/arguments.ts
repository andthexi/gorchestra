import { ArgumentValue } from './argumentValues.js'
import { Schema } from './schemas.js'
import { type Metadata } from './utils.js'
import { Validator } from './validators.js'

export type ArgumentDescription = Metadata &
	(
		| { type: 'string' | 'number' | 'boolean' | 'schema' }
		| { type: 'optional' | 'record' | 'list'; argument: ArgumentDescription }
	)

type ArgumentDefinition<Value> = ArgumentDescription & {
	valueDescriptor: (value: Value) => unknown
}

export class Argument<Value> {
	declare readonly valueType: Value
	readonly #description: ArgumentDescription
	readonly #valueDescriptor: (value: Value) => unknown
	protected constructor({ valueDescriptor, ...description }: ArgumentDefinition<Value>) {
		this.#description = description
		this.#valueDescriptor = valueDescriptor
	}

	static string(metadata: Metadata = {}): Argument<string> {
		return new Argument({ type: 'string', ...metadata, valueDescriptor: (value) => value })
	}

	static number(metadata: Metadata = {}): Argument<number> {
		return new Argument({ type: 'number', ...metadata, valueDescriptor: (value) => value })
	}

	static boolean(metadata: Metadata = {}): Argument<boolean> {
		return new Argument({ type: 'boolean', ...metadata, valueDescriptor: (value) => value })
	}

	static schema<Value = unknown, Async extends boolean = false>(
		metadata: Metadata = {},
	): Argument<Schema<Value, Record<never, never>, Async>> {
		return new Argument({ type: 'schema', ...metadata, valueDescriptor: (value) => value.describe() })
	}

	static optional<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Value | undefined> {
		return new Argument({
			type: 'optional',
			argument: argument.describe(),
			...metadata,
			valueDescriptor: (value) => (value === undefined ? undefined : argument.value(value).describe()),
		})
	}

	static record<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument({
			type: 'record',
			argument: argument.describe(),
			...metadata,
			valueDescriptor: (value) =>
				Object.fromEntries(Object.entries(value).map(([key, item]) => [key, argument.value(item).describe()])),
		})
	}

	static list<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<readonly Value[]> {
		return new Argument({
			type: 'list',
			argument: argument.describe(),
			...metadata,
			valueDescriptor: (value) => value.map((item) => argument.value(item).describe()),
		})
	}

	value(value: Value): ArgumentValue<Value> {
		return new ArgumentValue<Value>(value, this.#valueDescriptor)
	}

	describe(): ArgumentDescription {
		return this.#description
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
			{ type: 'string', label: 'Text' },
			{ type: 'number' },
			{ type: 'boolean' },
			{ type: 'schema' },
			{ type: 'optional', argument: { type: 'list', argument: { type: 'string' } } },
			{ type: 'record', argument: { type: 'number' } },
		])
	})
}
