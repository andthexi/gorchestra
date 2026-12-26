import { v } from 'valleyed'

import { ArgumentValue } from './argumentValues.js'
import type { Acceptance } from './guarantees.js'
import type { Language } from './languages.js'
import type { SchemaDescription } from './schemas.js'
import { Schema } from './schemas.js'
import type { Metadata } from './utils.js'
import { assertPipe, catchValidationError } from './utils.js'

export type ArgumentDescription = Metadata & {
	type: string
	optional: boolean
	kind: { type: 'primitive' } | { type: 'composite'; argument: ArgumentDescription }
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type ArgumentLanguage = Language<{}, {}>

type LiteralValue = string | number | boolean | null

type ArgumentDefinition<Value, Description, Optional extends boolean> = {
	type: string
	optional: Optional
	metadata: Metadata
	kind: { type: 'primitive' } | { type: 'composite'; argument: { describe(): ArgumentDescription } }
	bind: (value: Value) => ArgumentValue<Value, Description>
	restore: (value: Description, language: ArgumentLanguage) => Value
}

type InbuiltArgumentFields<Value, Description, Optional extends boolean> = Metadata &
	Omit<ArgumentDefinition<Value, Description, Optional>, 'type' | 'kind' | 'metadata' | 'bind' | 'restore'>

type InbuiltArgumentDefinition<Value, Description, Optional extends boolean> =
	| InbuiltArgumentFields<Value, Description, Optional>
	| ([Optional] extends [false]
			? Omit<InbuiltArgumentFields<Value, Description, Optional>, 'optional'> &
					Partial<Pick<InbuiltArgumentFields<Value, Description, Optional>, 'optional'>>
			: never)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class Argument<Value, Description = any, Optional extends boolean = false> {
	declare readonly valueType: Value
	readonly #definition: ArgumentDefinition<Value, Description, Optional>

	protected constructor(definition: ArgumentDefinition<Value, Description, Optional>) {
		this.#definition = {
			...definition,
			metadata: { ...definition.metadata },
			kind: { ...definition.kind },
		}
	}

	static string(definition?: InbuiltArgumentDefinition<string, string, false>): Argument<string, string, false>
	static string<Optional extends boolean>(
		definition: InbuiltArgumentDefinition<string, string, Optional>,
	): Argument<string, string, Optional>
	static string(
		definition:
			InbuiltArgumentDefinition<string, string, boolean> | InbuiltArgumentDefinition<string, string, false> = {},
	): Argument<string, string, boolean> {
		const { optional = false, ...metadata } = definition
		return new Argument<string, string, boolean>({
			type: 'string',
			optional,
			metadata,
			kind: { type: 'primitive' },
			bind: (value) => new ArgumentValue(value, (bound) => assertPipe(v.string(), bound)),
			restore: (value) => assertPipe(v.string(), value),
		})
	}

	static number(definition?: InbuiltArgumentDefinition<number, number, false>): Argument<number, number, false>
	static number<Optional extends boolean>(
		definition: InbuiltArgumentDefinition<number, number, Optional>,
	): Argument<number, number, Optional>
	static number(
		definition:
			InbuiltArgumentDefinition<number, number, boolean> | InbuiltArgumentDefinition<number, number, false> = {},
	): Argument<number, number, boolean> {
		const { optional = false, ...metadata } = definition
		return new Argument<number, number, boolean>({
			type: 'number',
			optional,
			metadata,
			kind: { type: 'primitive' },
			bind: (value) => new ArgumentValue(value, (bound) => assertPipe(v.number(), bound)),
			restore: (value) => assertPipe(v.number(), value),
		})
	}

	static boolean(definition?: InbuiltArgumentDefinition<boolean, boolean, false>): Argument<boolean, boolean, false>
	static boolean<Optional extends boolean>(
		definition: InbuiltArgumentDefinition<boolean, boolean, Optional>,
	): Argument<boolean, boolean, Optional>
	static boolean(
		definition:
			| InbuiltArgumentDefinition<boolean, boolean, boolean>
			| InbuiltArgumentDefinition<boolean, boolean, false> = {},
	): Argument<boolean, boolean, boolean> {
		const { optional = false, ...metadata } = definition
		return new Argument<boolean, boolean, boolean>({
			type: 'boolean',
			optional,
			metadata,
			kind: { type: 'primitive' },
			bind: (value) => new ArgumentValue(value, (bound) => assertPipe(v.boolean(), bound)),
			restore: (value) => assertPipe(v.boolean(), value),
		})
	}

	static literal(
		definition?: InbuiltArgumentDefinition<LiteralValue, LiteralValue, false>,
	): Argument<LiteralValue, LiteralValue, false>
	static literal<Optional extends boolean>(
		definition: InbuiltArgumentDefinition<LiteralValue, LiteralValue, Optional>,
	): Argument<LiteralValue, LiteralValue, Optional>
	static literal(
		definition:
			| InbuiltArgumentDefinition<LiteralValue, LiteralValue, boolean>
			| InbuiltArgumentDefinition<LiteralValue, LiteralValue, false> = {},
	): Argument<LiteralValue, LiteralValue, boolean> {
		const { optional = false, ...metadata } = definition

		const pipe = v.or([
			v.string(),
			v.number().pipe(v.custom<number>((value) => Number.isFinite(value), 'must be finite')),
			v.boolean(),
			v.null(),
		])

		return new Argument<LiteralValue, LiteralValue, boolean>({
			type: 'literal',
			optional,
			metadata,
			kind: { type: 'primitive' },
			bind: (value) => new ArgumentValue(value, (bound) => assertPipe(pipe, bound)),
			restore: (value) => assertPipe(pipe, value),
		})
	}

	static schema<Value = unknown, Async extends boolean = false>(
		definition?: InbuiltArgumentDefinition<Schema<Value, Record<never, never>, Async>, SchemaDescription, false>,
	): Argument<Schema<Value, Record<never, never>, Async>, SchemaDescription, false>
	static schema<Value = unknown, Async extends boolean = false>(
		definition: InbuiltArgumentDefinition<Schema<Value, Record<never, never>, Async>, SchemaDescription, true>,
	): Argument<Schema<Value, Record<never, never>, Async>, SchemaDescription, true>
	static schema<Value = unknown, Async extends boolean = false, Optional extends boolean = boolean>(
		definition: InbuiltArgumentDefinition<Schema<Value, Record<never, never>, Async>, SchemaDescription, Optional>,
	): Argument<Schema<Value, Record<never, never>, Async>, SchemaDescription, Optional>
	static schema<Value = unknown, Async extends boolean = false>(
		definition:
			| InbuiltArgumentDefinition<Schema<Value, Record<never, never>, Async>, SchemaDescription, boolean>
			| InbuiltArgumentDefinition<Schema<Value, Record<never, never>, Async>, SchemaDescription, false> = {},
	): Argument<Schema<Value, Record<never, never>, Async>, SchemaDescription, boolean> {
		const { optional = false, ...metadata } = definition
		return new Argument<Schema<Value, Record<never, never>, Async>, SchemaDescription, boolean>({
			type: 'schema',
			optional,
			metadata,
			kind: { type: 'primitive' },
			bind: (value) =>
				new ArgumentValue(value, (bound) =>
					assertPipe(
						v.instanceOf(Schema as unknown as new () => Schema<unknown, Record<never, never>, boolean>),
						bound,
					).describe(),
				),
			restore: (value, language) =>
				language.restore(value) as Schema<Value, Record<never, never>, Async, Acceptance<unknown>>,
		})
	}

	static record<Value, Description, ChildOptional extends boolean>(
		argument: Argument<Value, Description, ChildOptional>,
		definition?: InbuiltArgumentDefinition<Record<string, Value>, Record<string, Description>, false>,
	): Argument<Record<string, Value>, Record<string, Description>, false>
	static record<Value, Description, ChildOptional extends boolean, Optional extends boolean>(
		argument: Argument<Value, Description, ChildOptional>,
		definition: InbuiltArgumentDefinition<Record<string, Value>, Record<string, Description>, Optional>,
	): Argument<Record<string, Value>, Record<string, Description>, Optional>
	static record<Value, Description, ChildOptional extends boolean>(
		argument: Argument<Value, Description, ChildOptional>,
		definition:
			| InbuiltArgumentDefinition<Record<string, Value>, Record<string, Description>, boolean>
			| InbuiltArgumentDefinition<Record<string, Value>, Record<string, Description>, false> = {},
	): Argument<Record<string, Value>, Record<string, Description>, boolean> {
		const { optional = false, ...metadata } = definition
		return new Argument<Record<string, Value>, Record<string, Description>, boolean>({
			type: 'record',
			optional,
			metadata,
			kind: { type: 'composite', argument },
			bind: (value) => {
				const children = mapArgumentRecord(value, (child) => argument.value(child))
				return new ArgumentValue<Record<string, Value>, Record<string, Description>>(
					Object.fromEntries(Object.entries(children).map(([key, child]) => [key, child.value])),
					() => mapArgumentRecord(children, (child) => child.describe()),
				)
			},
			restore: (value, language) => mapArgumentRecord(value, (child) => argument.restore(child, language)),
		})
	}

	static list<Value, Description, ChildOptional extends boolean>(
		argument: Argument<Value, Description, ChildOptional>,
		definition?: InbuiltArgumentDefinition<readonly Value[], readonly Description[], false>,
	): Argument<readonly Value[], readonly Description[], false>
	static list<Value, Description, ChildOptional extends boolean, Optional extends boolean>(
		argument: Argument<Value, Description, ChildOptional>,
		definition: InbuiltArgumentDefinition<readonly Value[], readonly Description[], Optional>,
	): Argument<readonly Value[], readonly Description[], Optional>
	static list<Value, Description, ChildOptional extends boolean>(
		argument: Argument<Value, Description, ChildOptional>,
		definition:
			| InbuiltArgumentDefinition<readonly Value[], readonly Description[], boolean>
			| InbuiltArgumentDefinition<readonly Value[], readonly Description[], false> = {},
	): Argument<readonly Value[], readonly Description[], boolean> {
		const { optional = false, ...metadata } = definition
		return new Argument<readonly Value[], readonly Description[], boolean>({
			type: 'list',
			optional,
			metadata,
			kind: { type: 'composite', argument },
			bind: (value) => {
				const children = mapArgumentArray(value, (child: Value) => argument.value(child))
				return new ArgumentValue<readonly Value[], readonly Description[]>(
					children.map((c) => c.value),
					() => mapArgumentArray(children, (child) => child.describe()),
				)
			},
			restore: (value, language) => mapArgumentArray(value, (child) => argument.restore(child, language)),
		})
	}

	get optional(): Optional {
		return this.#definition.optional
	}

	value(value: Value): ArgumentValue<Value, Description> {
		return this.#definition.bind(value)
	}

	restore(describedValue: Description, language: ArgumentLanguage): Value {
		return this.#definition.restore(describedValue, language)
	}

	describe(): ArgumentDescription {
		const { type, optional, kind, metadata } = this.#definition
		switch (kind.type) {
			case 'primitive':
				return { ...metadata, type, optional, kind: { type: 'primitive' } }
			case 'composite':
				return { ...metadata, type, optional, kind: { type: 'composite', argument: kind.argument.describe() } }
			default:
				throw new Error('Invalid Argument kind')
		}
	}
}

const mapArgumentRecord = <Value, Output>(value: Record<string, Value>, mapValue: (value: Value) => Output) =>
	assertPipe(v.record(v.string(), catchValidationError(mapValue)), value)

const mapArgumentArray = <Value, Output>(value: readonly Value[], mapValue: (value: Value) => Output) =>
	assertPipe(v.array(catchValidationError(mapValue)), value)

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest

	it('preserves string argument optionality and metadata', () => {
		const implicit = Argument.string()
		const required = Argument.string({ optional: false })
		const optional = Argument.string({ optional: true, label: 'Optional' })
		const named = Argument.string({ label: 'Named' })
		const definition: Metadata & { optional: boolean } = { optional: true, label: 'Configured' }
		const configured = Argument.string(definition)

		expectTypeOf<typeof implicit>().toEqualTypeOf<Argument<string, string, false>>()
		expectTypeOf<typeof required>().toEqualTypeOf<Argument<string, string, false>>()
		expectTypeOf<typeof optional>().toEqualTypeOf<Argument<string, string, true>>()
		expectTypeOf<typeof named>().toEqualTypeOf<Argument<string, string, false>>()
		expectTypeOf<typeof configured>().toEqualTypeOf<Argument<string, string, boolean>>()
		expectTypeOf<typeof optional.valueType>().toEqualTypeOf<string>()

		expect(implicit.optional).toBe(false)
		expect(required.optional).toBe(false)
		expect(named.optional).toBe(false)
		expect(optional.optional).toBe(true)
		expect(optional.value('text').describe()).toBe('text')
		expect(optional.describe()).toEqual({
			type: 'string',
			optional: true,
			label: 'Optional',
			kind: { type: 'primitive' },
		})
		definition.optional = false
		definition.label = 'Changed'
		expect(configured.optional).toBe(true)
		expect(configured.describe().label).toBe('Configured')
	})

	it('preserves literal Argument optionality and metadata', () => {
		const implicit = Argument.literal()
		const required = Argument.literal({ optional: false })
		const optional = Argument.literal({ optional: true, label: 'Expected value' })
		const definition: InbuiltArgumentDefinition<LiteralValue, LiteralValue, boolean> = {
			optional: Boolean('configured'),
			label: 'Configured',
		}
		const configured = Argument.literal(definition)

		expectTypeOf<typeof implicit>().toEqualTypeOf<Argument<LiteralValue, LiteralValue, false>>()
		expectTypeOf<typeof required.optional>().toEqualTypeOf<false>()
		expectTypeOf<typeof optional.optional>().toEqualTypeOf<true>()
		expectTypeOf<typeof configured.optional>().toEqualTypeOf<boolean>()
		expectTypeOf<typeof optional.valueType>().toEqualTypeOf<LiteralValue>()
		expect([implicit.optional, required.optional, optional.optional]).toEqual([false, false, true])
		expect(optional.describe()).toEqual({
			type: 'literal',
			optional: true,
			label: 'Expected value',
			kind: { type: 'primitive' },
		})
		definition.optional = false
		definition.label = 'Changed'
		expect(configured.optional).toBe(true)
		expect(configured.describe().label).toBe('Configured')
	})

	it('describes and restores literal values through native union validation', async () => {
		const { Language } = await import('./languages.js')
		const language = Language.from({ types: {}, codecs: {} })
		for (const argument of [Argument.literal(), Argument.literal({ optional: true })]) {
			for (const value of ['hello', '', 2, 0, -0, -2, 3.5, Number.MAX_VALUE, true, false, null]) {
				const bound = argument.value(value)
				expect(bound.value).toBe(value)
				expect(bound.describe()).toBe(value)
				expect(argument.restore(value, language)).toBe(value)
			}
		}
	})

	it('keeps literal binding lazy but validates descriptions and restoration', async () => {
		const { Language } = await import('./languages.js')
		const { ValidationError } = await import('./validators.js')
		const language = Language.from({ types: {}, codecs: {} })
		for (const argument of [Argument.literal(), Argument.literal({ optional: true })]) {
			for (const value of [undefined, NaN, Infinity, -Infinity, [], {}, new Date(0), 1n]) {
				const forged = value as unknown as LiteralValue
				const bound = argument.value(forged)
				expect(bound.value).toBe(value)
				expect(() => bound.describe()).toThrow(ValidationError)
				expect(() => argument.restore(forged, language)).toThrow(ValidationError)
			}
		}
	})

	it('preserves number and boolean factory optionality', async () => {
		const { Language } = await import('./languages.js')
		const language = Language.from({ types: {}, codecs: {} })
		const numeric = Argument.number()
		const numericRequired = Argument.number({ optional: false })
		const numericOptional = Argument.number({ optional: true, label: 'Numeric' })
		const truth = Argument.boolean()
		const truthRequired = Argument.boolean({ optional: false })
		const truthOptional = Argument.boolean({ optional: true, label: 'Truth' })
		const definition: InbuiltArgumentDefinition<number, number, boolean> = { optional: Boolean('configured') }
		const configured = Argument.number(definition)

		expectTypeOf<typeof numeric>().toEqualTypeOf<Argument<number, number, false>>()
		expectTypeOf<typeof numericRequired>().toEqualTypeOf<Argument<number, number, false>>()
		expectTypeOf<typeof numericOptional>().toEqualTypeOf<Argument<number, number, true>>()
		expectTypeOf<typeof truth>().toEqualTypeOf<Argument<boolean, boolean, false>>()
		expectTypeOf<typeof truthRequired>().toEqualTypeOf<Argument<boolean, boolean, false>>()
		expectTypeOf<typeof truthOptional>().toEqualTypeOf<Argument<boolean, boolean, true>>()
		expectTypeOf<typeof configured>().toEqualTypeOf<Argument<number, number, boolean>>()
		expect(configured.optional).toBe(definition.optional)
		expect([numeric.optional, numericRequired.optional, numericOptional.optional]).toEqual([false, false, true])
		expect([truth.optional, truthRequired.optional, truthOptional.optional]).toEqual([false, false, true])
		expect(numericOptional.describe().label).toBe('Numeric')
		expect(truthOptional.describe().label).toBe('Truth')
		expect(numericOptional.restore(37, language)).toBe(37)
		expect(truthOptional.restore(true, language)).toBe(true)
		expect(() => numericOptional.restore(undefined as unknown as number, language)).toThrow()
		expect(() => truthOptional.restore(undefined as unknown as boolean, language)).toThrow()
	})

	it('preserves Schema and composite factory optionality without inheriting child flags', async () => {
		const { Validator } = await import('./validators.js')
		const child = Schema.from({
			type: 'child',
			validator: new Validator<string, [], false>(() => (value, ctx) => ctx.valid(String(value)), false),
			arguments: [],
			availableUses: {},
		})
		const base = Argument.schema<string>()
		const required = Argument.schema<string>({ optional: false })
		const optional = Argument.schema<string>({ optional: true, label: 'Schema' })
		const asyncOptional = Argument.schema<string, true>({ optional: true })
		const definition: InbuiltArgumentDefinition<
			Schema<string, Record<never, never>, false>,
			SchemaDescription,
			boolean
		> = { optional: Boolean('configured') }
		const configured = Argument.schema<string>(definition)
		const items = Argument.list(optional)
		const requiredItems = Argument.list(optional, { optional: false })
		const optionalItems = Argument.list(optional, { optional: true, label: 'Items' })
		const entries = Argument.record(optional)
		const requiredEntries = Argument.record(optional, { optional: false })
		const optionalEntries = Argument.record(optional, { optional: true, label: 'Entries' })

		type Child = Schema<string, Record<never, never>, false>
		expectTypeOf<typeof base>().toEqualTypeOf<Argument<Child, SchemaDescription, false>>()
		expectTypeOf<typeof required>().toEqualTypeOf<Argument<Child, SchemaDescription, false>>()
		expectTypeOf<typeof optional>().toEqualTypeOf<Argument<Child, SchemaDescription, true>>()
		expectTypeOf<typeof asyncOptional>().toEqualTypeOf<
			Argument<Schema<string, Record<never, never>, true>, SchemaDescription, true>
		>()
		expectTypeOf<typeof configured>().toEqualTypeOf<Argument<Child, SchemaDescription, boolean>>()
		expect(configured.optional).toBe(definition.optional)
		expect(asyncOptional.optional).toBe(true)
		expectTypeOf<typeof items>().toEqualTypeOf<Argument<readonly Child[], readonly SchemaDescription[], false>>()
		expectTypeOf<typeof requiredItems>().toEqualTypeOf<
			Argument<readonly Child[], readonly SchemaDescription[], false>
		>()
		expectTypeOf<typeof optionalItems>().toEqualTypeOf<
			Argument<readonly Child[], readonly SchemaDescription[], true>
		>()
		expectTypeOf<typeof entries>().toEqualTypeOf<
			Argument<Record<string, Child>, Record<string, SchemaDescription>, false>
		>()
		expectTypeOf<typeof requiredEntries>().toEqualTypeOf<
			Argument<Record<string, Child>, Record<string, SchemaDescription>, false>
		>()
		expectTypeOf<typeof optionalEntries>().toEqualTypeOf<
			Argument<Record<string, Child>, Record<string, SchemaDescription>, true>
		>()
		expect([base.optional, required.optional, optional.optional]).toEqual([false, false, true])
		expect([items.optional, requiredItems.optional, optionalItems.optional]).toEqual([false, false, true])
		expect([entries.optional, requiredEntries.optional, optionalEntries.optional]).toEqual([false, false, true])
		expect(optional.value(child).describe()).toEqual({ type: 'child' })
		expect(optionalItems.value([child]).describe()).toEqual([{ type: 'child' }])
		expect(optionalEntries.value({ named: child }).describe()).toEqual({ named: { type: 'child' } })
		expect(optionalItems.describe().label).toBe('Items')
		expect(optionalEntries.describe().label).toBe('Entries')
	})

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
			optional: false,
			kind: {
				type: 'composite',
				argument: { type: 'string', optional: false, label: 'Child', kind: { type: 'primitive' } },
			},
		})
	})
}
