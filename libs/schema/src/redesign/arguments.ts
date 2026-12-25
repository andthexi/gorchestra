import { v } from 'valleyed'

import { ArgumentValue } from './argumentValues.js'
import { Schema } from './schemas.js'
import { type Metadata } from './utils.js'

export type ArgumentDescription = Metadata & {
	type: string
	kind: { type: 'primitive' } | { type: 'composite'; argument: ArgumentDescription }
}

type RestoreSchema = (description: unknown) => Schema<unknown, Record<never, never>, boolean>

type ArgumentDefinition<Value> = {
	type: string
	metadata: Metadata
	kind: { type: 'primitive' } | { type: 'composite'; argument: { describe(): ArgumentDescription } }
	describe: (value: Value) => unknown
	restore: (value: unknown, restoreSchema: RestoreSchema) => Value
}

export class Argument<Value> {
	declare readonly valueType: Value
	readonly #definition: ArgumentDefinition<Value>

	protected constructor(definition: ArgumentDefinition<Value>) {
		this.#definition = {
			...definition,
			metadata: { ...definition.metadata },
			kind: { ...definition.kind },
		}
	}

	static string(metadata: Metadata = {}): Argument<string> {
		return new Argument({
			type: 'string',
			metadata,
			kind: { type: 'primitive' },
			describe: (value) => v.assert(v.string(), value),
			restore: (value) => v.assert(v.string(), value),
		})
	}

	static number(metadata: Metadata = {}): Argument<number> {
		return new Argument({
			type: 'number',
			metadata,
			kind: { type: 'primitive' },
			describe: (value) => v.assert(v.number(), value),
			restore: (value) => v.assert(v.number(), value),
		})
	}

	static boolean(metadata: Metadata = {}): Argument<boolean> {
		return new Argument({
			type: 'boolean',
			metadata,
			kind: { type: 'primitive' },
			describe: (value) => v.assert(v.boolean(), value),
			restore: (value) => v.assert(v.boolean(), value),
		})
	}

	static schema<Value = unknown, Async extends boolean = false>(
		metadata: Metadata = {},
	): Argument<Schema<Value, Record<never, never>, Async>> {
		return new Argument<Schema<Value, Record<never, never>, Async>>({
			type: 'schema',
			metadata,
			kind: { type: 'primitive' },
			describe: (value) =>
				v
					.assert(
						v.instanceOf(Schema as unknown as new () => Schema<unknown, Record<never, never>, boolean>),
						value,
					)
					.describe(),
			restore: (value, restoreSchema) => restoreSchema(value) as Schema<Value, Record<never, never>, Async>,
		})
	}

	static optional<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Value | undefined> {
		return new Argument<Value | undefined>({
			type: 'optional',
			metadata,
			kind: { type: 'composite', argument },
			describe: (value) =>
				v.assert(v.optional(v.any<Value>().pipe((value) => argument.value(value).describe())), value),
			restore: (value, restoreSchema) =>
				v.assert(v.optional(v.any<Value>().pipe((value) => argument.restore(value, restoreSchema))), value),
		})
	}

	static record<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument<Record<string, Value>>({
			type: 'record',
			metadata,
			kind: { type: 'composite', argument },
			describe: (value) =>
				v.assert(
					v.record(
						v.string(),
						v.any<Value>().pipe((value) => argument.value(value).describe()),
					),
					value,
				),
			restore: (value, restoreSchema) =>
				v.assert(
					v.record(
						v.string(),
						v.any<Value>().pipe((value) => argument.restore(value, restoreSchema)),
					),
					value,
				),
		})
	}

	static list<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<readonly Value[]> {
		return new Argument<readonly Value[]>({
			type: 'list',
			metadata,
			kind: { type: 'composite', argument },
			describe: (value) =>
				v.assert(v.array(v.any<Value>().pipe((value) => argument.value(value).describe())), value),
			restore: (value, restoreSchema) =>
				v.assert(v.array(v.any<Value>().pipe((value) => argument.restore(value, restoreSchema))), value),
		})
	}

	value(value: Value): ArgumentValue<Value> {
		return new ArgumentValue(value, (value) => this.#definition.describe(value))
	}

	restore(describedValue: unknown, restoreSchema: RestoreSchema): Value {
		return this.#definition.restore(describedValue, restoreSchema)
	}

	describe(): ArgumentDescription {
		const { type, kind, metadata } = this.#definition
		switch (kind.type) {
			case 'primitive':
				return { ...metadata, type, kind: { type: 'primitive' } }
			case 'composite':
				return { ...metadata, type, kind: { type: 'composite', argument: kind.argument.describe() } }
			default:
				throw new Error('Invalid Argument kind')
		}
	}
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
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
}
