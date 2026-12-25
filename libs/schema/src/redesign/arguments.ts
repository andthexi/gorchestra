import { v } from 'valleyed'

import { ArgumentValue } from './argumentValues.js'
import type { Language } from './languages.js'
import { Schema, type SchemaDescription } from './schemas.js'
import { type Metadata } from './utils.js'

export type ArgumentDescription = Metadata & {
	type: string
	kind: { type: 'primitive' } | { type: 'composite'; argument: ArgumentDescription }
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type ArgumentLanguage = Language<{}, {}>

type ArgumentDefinition<Value, Description> = {
	type: string
	metadata: Metadata
	kind: { type: 'primitive' } | { type: 'composite'; argument: { describe(): ArgumentDescription } }
	describe: (value: Value) => Description
	restore: (value: Description, language: ArgumentLanguage) => Value
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class Argument<Value, Description = any> {
	declare readonly valueType: Value
	readonly #definition: ArgumentDefinition<Value, Description>

	protected constructor(definition: ArgumentDefinition<Value, Description>) {
		this.#definition = {
			...definition,
			metadata: { ...definition.metadata },
			kind: { ...definition.kind },
		}
	}

	static string(metadata: Metadata = {}): Argument<string, string> {
		return new Argument({
			type: 'string',
			metadata,
			kind: { type: 'primitive' },
			describe: (value) => v.assert(v.string(), value),
			restore: (value) => v.assert(v.string(), value),
		})
	}

	static number(metadata: Metadata = {}): Argument<number, number> {
		return new Argument({
			type: 'number',
			metadata,
			kind: { type: 'primitive' },
			describe: (value) => v.assert(v.number(), value),
			restore: (value) => v.assert(v.number(), value),
		})
	}

	static boolean(metadata: Metadata = {}): Argument<boolean, boolean> {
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
	): Argument<Schema<Value, Record<never, never>, Async>, SchemaDescription> {
		return new Argument<Schema<Value, Record<never, never>, Async>, SchemaDescription>({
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
			restore: (value, language) => language.restore(value) as Schema<Value, Record<never, never>, Async>,
		})
	}

	static optional<Value, Description>(
		argument: Argument<Value, Description>,
		metadata: Metadata = {},
	): Argument<Value | undefined, Description | undefined> {
		return new Argument<Value | undefined, Description | undefined>({
			type: 'optional',
			metadata,
			kind: { type: 'composite', argument },
			describe: (value) =>
				v.assert(v.optional(v.any<Value>().pipe((value) => argument.value(value).describe())), value),
			restore: (value, restoreSchema) =>
				v.assert(
					v.optional(v.any<Description>().pipe((value) => argument.restore(value, restoreSchema))),
					value,
				),
		})
	}

	static record<Value, Description>(
		argument: Argument<Value, Description>,
		metadata: Metadata = {},
	): Argument<Record<string, Value>, Record<string, Description>> {
		return new Argument<Record<string, Value>, Record<string, Description>>({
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
						v.any<Description>().pipe((value) => argument.restore(value, restoreSchema)),
					),
					value,
				),
		})
	}

	static list<Value, Description>(
		argument: Argument<Value, Description>,
		metadata: Metadata = {},
	): Argument<readonly Value[], readonly Description[]> {
		return new Argument<readonly Value[], readonly Description[]>({
			type: 'list',
			metadata,
			kind: { type: 'composite', argument },
			describe: (value) =>
				v.assert(v.array(v.any<Value>().pipe((value) => argument.value(value).describe())), value),
			restore: (value, restoreSchema) =>
				v.assert(v.array(v.any<Description>().pipe((value) => argument.restore(value, restoreSchema))), value),
		})
	}

	value(value: Value): ArgumentValue<Value, Description> {
		return new ArgumentValue(value, (value) => this.#definition.describe(value))
	}

	restore(describedValue: Description, language: ArgumentLanguage): Value {
		return this.#definition.restore(describedValue, language)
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
	it('restores primitive values without coercion or normalization', async () => {
		const { Language } = await import('./languages.js')
		const language = Language.from({ types: {}, codecs: {} })

		expect(Argument.string().restore(' unchanged ', language)).toBe(' unchanged ')
		expect(Argument.number().restore(3.5, language)).toBe(3.5)
		expect(Argument.boolean().restore(false, language)).toBe(false)
		// Forged input still receives runtime validation at restoration boundaries.
		expect(() => Argument.string().restore(3 as unknown as string, language)).toThrow()
		expect(() => Argument.number().restore('3' as unknown as number, language)).toThrow()
		expect(() => Argument.boolean().restore(0 as unknown as boolean, language)).toThrow()
	})

	it('restores list items and record entries into new containers', async () => {
		const { Language } = await import('./languages.js')
		const language = Language.from({ types: {}, codecs: {} })
		const values = [3, 5]
		const entries = { first: 3, second: 5 }
		const list = Argument.list(Argument.number()).restore(values, language)
		const record = Argument.record(Argument.number()).restore(entries, language)

		expect(list).toEqual(values)
		expect(list).not.toBe(values)
		expect(record).toEqual(entries)
		expect(record).not.toBe(entries)
		expect(() =>
			Argument.list(Argument.number()).restore(['3'] as unknown as readonly number[], language),
		).toThrow()
		expect(() =>
			Argument.record(Argument.number()).restore({ first: '3' } as unknown as Record<string, number>, language),
		).toThrow()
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
