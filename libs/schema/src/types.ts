import { PipeError, v } from 'valleyed'
import type { Pipe } from 'valleyed'

import { Argument } from './arguments.js'
import type { ArgumentLanguage } from './arguments.js'
import type { ArgumentValues } from './argumentValues.js'
import type { Acceptance } from './guarantees.js'
import { Rule } from './rules.js'
import type { RuleDefinition, RuleDescription, RuleInstance } from './rules.js'
import { Schema } from './schemas.js'
import type {
	SchemaAuthoring,
	SchemaChain,
	SchemaDescription,
	SchemaFactories,
	SchemaFactory,
	SchemaValue,
} from './schemas.js'
import type { UseAuthoring, UseFactories, UseFactory, UseValue } from './uses.js'
import type { Metadata } from './utils.js'
import { ValidationContext, Validator } from './validators.js'
import type { ValidatorFn } from './validators.js'

type TypeRules<Authoring extends UseAuthoring> =
	SchemaFactories<ReturnType<Authoring>> extends infer Factories extends UseFactories<unknown>
		? [Factories] extends [never]
			? Record<never, never>
			: { [Name in keyof Factories]: Rule<Factories[Name]> }
		: never

export type TypeAuthoring<
	Value,
	Args extends unknown[],
	Async extends boolean,
	Rules extends Record<string, RuleInstance>,
> = { [Name in keyof Rules]: ReturnType<Rules[Name]['use']> } extends infer Factories extends UseFactories<Value>
	? SchemaFactory<Value, Args, Async, Factories>
	: never
export type TypeDescription = RuleDescription & { rules?: Record<string, RuleDescription> }
export type TypeInstance = Pick<Type<SchemaAuthoring>, 'use' | 'describe' | 'restorePipe'> & {
	readonly rules: Readonly<Record<string, RuleInstance>>
}
export type TypeDefinition<Authoring extends UseAuthoring> = RuleDefinition<Authoring> &
	(SchemaFactories<ReturnType<Authoring>> extends infer Factories extends UseFactories<unknown>
		? [Factories] extends [never]
			? { rules?: Record<string, never> }
			: keyof Factories extends never
				? { rules?: Record<string, never> }
				: { rules: { [Name in keyof Factories]: Rule<Factories[Name]> } }
		: never)

export class Type<Authoring extends UseAuthoring> extends Rule<Authoring> {
	readonly #rules: Readonly<TypeRules<Authoring>>
	readonly #binding

	protected constructor(
		{
			rules,
			...definition
		}: RuleDefinition<Authoring> & {
			rules: Readonly<
				SchemaFactories<ReturnType<Authoring>> extends infer Factories extends UseFactories<unknown>
					? [Factories] extends [never]
						? Record<never, never>
						: { [Name in keyof Factories]: Rule<Factories[Name]> }
					: never
			>
		},
		binding:
			| { type: 'primitive' }
			| { type: 'composite'; capability: (...args: Parameters<Authoring>) => ReturnType<Authoring>['async'] },
	) {
		super(definition)
		this.#rules = { ...rules }
		this.#binding = { ...binding }
	}

	static override from<Authoring extends UseAuthoring>(definition: TypeDefinition<Authoring>): Type<Authoring> {
		return new Type<Authoring>(
			{ ...definition, rules: (definition.rules ?? {}) as TypeRules<Authoring> },
			{ type: 'primitive' },
		)
	}

	static composite<Authoring extends UseAuthoring>(
		definition: TypeDefinition<Authoring>,
		capability: (...args: Parameters<Authoring>) => ReturnType<Authoring>['async'],
	): Type<Authoring> {
		return new Type<Authoring>(
			{ ...definition, rules: (definition.rules ?? {}) as TypeRules<Authoring> },
			{ type: 'composite', capability },
		)
	}

	get rules(): Readonly<
		SchemaFactories<ReturnType<Authoring>> extends infer Factories extends UseFactories<unknown>
			? [Factories] extends [never]
				? Record<never, never>
				: { [Name in keyof Factories]: Rule<Factories[Name]> }
			: never
	> {
		return this.#rules
	}

	override use(name: string): Authoring {
		const registry: Readonly<Record<string, RuleInstance>> = this.#rules
		const availableUses = Object.fromEntries(Object.entries(registry).map(([name, rule]) => [name, rule.use(name)]))
		return ((...args: Parameters<Authoring>) => {
			const bound: {
				validator: Validator<
					UseValue<ReturnType<Authoring>>,
					Parameters<Authoring>,
					ReturnType<Authoring>['async'],
					Acceptance<unknown>
				>
			} = { validator: this }
			switch (this.#binding.type) {
				case 'primitive':
					break
				case 'composite':
					bound.validator = new Validator(
						this.compile.bind(this),
						this.#binding.capability(...args),
						this.guarantee,
					)
					break
				default:
					throw new Error('Unknown Type binding')
			}
			return Schema.from({
				type: name,
				validator: bound.validator,
				arguments: this.bindArguments(...args) as unknown as ArgumentValues<Parameters<Authoring>>,
				availableUses: availableUses as unknown as UseFactories<UseValue<ReturnType<Authoring>>>,
			})
		}) as unknown as Authoring
	}

	override restorePipe(name: string, language: ArgumentLanguage) {
		return v.object({
			type: v.is(name),
			arguments: this.argumentsPipe(this.argumentDefinitions, language),
			uses: v
				.define<SchemaDescription['uses'], SchemaDescription['uses']>((val) => {
					const uses = val === undefined ? [] : val
					if (!Array.isArray(uses)) return uses
					const used = new Set<string>()
					for (const use of uses) {
						if (typeof use?.type !== 'string') return uses
						if (used.has(use.type)) return PipeError.root('duplicate rule use', use.type, use.type)
						used.add(use.type)
					}
					return uses
				})
				.pipe(
					v.array(
						v.discriminate(
							(v) => v?.type,
							Object.fromEntries(
								Object.entries(this.#rules).map(([name, rule]: [string, RuleInstance]) => [
									name,
									rule.restorePipe(name, language),
								]),
							),
						),
					),
				),
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}) as Pipe<SchemaDescription, SchemaDescription>
	}

	override metadata(metadata: Metadata): Type<Authoring> {
		const { arguments: _arguments, ...previous } = super.describe()
		return new Type<Authoring>(
			{
				...previous,
				...metadata,
				compile: this.compile.bind(this),
				arguments: this.argumentDefinitions as unknown as RuleDefinition<Authoring>['arguments'],
				async: this.async,
				rules: this.#rules,
				guarantee: this.guarantee,
			},
			this.#binding,
		)
	}

	override describe(): TypeDescription {
		const registry: Readonly<Record<string, RuleInstance>> = this.#rules
		const rules = Object.fromEntries(Object.entries(registry).map(([name, rule]) => [name, rule.describe()]))
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { Guarantee } = await import('./guarantees.js')
	const minimum = Rule.from<UseFactory<string, [minimum: number], false>>({
		guarantee: Guarantee.none(),
		label: 'Minimum length',
		arguments: [Argument.number({ label: 'Minimum' })],
		async: false,
		compile: (minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too short'] }]),
	})

	it('inherits Rule behavior and describes its available Rules without applying them', () => {
		const deferred = Rule.from<UseFactory<string, [], true>>({
			guarantee: Guarantee.none(),
			label: 'Deferred',
			arguments: [],
			async: true,
			compile: () => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
		})
		const type = Type.from<TypeAuthoring<string, [], false, { min: typeof minimum; deferred: typeof deferred }>>({
			guarantee: Guarantee.none(),
			label: 'Text',
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
			rules: { min: minimum, deferred },
		})

		const registry: Readonly<Record<string, RuleInstance>> = { min: minimum, text: type }
		expect(registry.min).toBe(minimum)
		expect(registry.text).toBe(type)
		expect(type).toBeInstanceOf(Rule)
		expect(type.async).toBe(false)
		expect(type.rules.min).toBe(minimum)
		expect(type.rules.deferred).toBe(deferred)
		expect(type.describe()).toEqual({
			label: 'Text',
			rules: { min: minimum.describe(), deferred: deferred.describe() },
		})
		expect(type.compile()('x', new ValidationContext(false))).toEqual({ valid: true, value: 'x' })
	})

	it('preserves its Rules, arguments, compiler, and capability across metadata copies', () => {
		const original = Type.from<TypeAuthoring<string, [prefix: string], false, { min: typeof minimum }>>({
			guarantee: Guarantee.none(),
			label: 'Before',
			description: 'Original',
			arguments: [Argument.string({ label: 'Prefix' })],
			async: false,
			compile: (prefix) => (value, ctx) => ctx.valid(prefix + String(value)),
			rules: { min: minimum },
		})
		const copy = original.metadata({ description: 'Updated' }).metadata({ label: 'After' })

		expect(copy).toBeInstanceOf(Type)
		expect(copy).not.toBe(original)
		expect(copy.rules).not.toBe(original.rules)
		expect(copy.rules.min).toBe(minimum)
		expect(copy.async).toBe(false)
		expect(copy.describe()).toEqual({ ...original.describe(), label: 'After', description: 'Updated' })
		expect(copy.compile('prefix:')(37, new ValidationContext(false))).toEqual({ valid: true, value: 'prefix:37' })
		expect(original.describe().label).toBe('Before')
		expect(original.describe().description).toBe('Original')
	})

	it('snapshots the supplied Rule registry', () => {
		const registry = { min: minimum }
		const type = Type.from<TypeAuthoring<string, [], false, typeof registry>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
			rules: registry,
		})
		registry.min = minimum.metadata({ label: 'Changed' })

		expect(type.rules.min).toBe(minimum)
		expect(type.describe().rules).toEqual({ min: minimum.describe() })
	})

	it('supports an empty Rule registry without adding an empty description map', () => {
		const type = Type.from<TypeAuthoring<string, [], false, Record<never, never>>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
			rules: {},
		})
		const copy = type.metadata({ label: 'Empty' })

		expect(type.rules).toEqual({})
		expect(type.describe()).toEqual({})
		expect(copy).toBeInstanceOf(Type)
		expect(copy.rules).toEqual({})
		expect(copy.describe()).toEqual({ label: 'Empty' })
		expect(copy.guarantee).toBe(type.guarantee)
	})

	it('creates a Type with an omitted Rule registry through its factory', () => {
		const type = Type.from<SchemaFactory<string, [], false>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		})

		expect(type).toBeInstanceOf(Type)
		expect(type).toBeInstanceOf(Rule)
		expect(type.rules).toEqual({})
		expect(type.use('text')().validate(3)).toEqual({ valid: true, value: '3' })
		expect(type.metadata({ label: 'Text' }).describe()).toEqual({ label: 'Text' })
	})

	it('preserves its own async declaration and async compiler on metadata copies', async () => {
		const original = Type.from<TypeAuthoring<string, [], true, { min: typeof minimum }>>({
			guarantee: Guarantee.none(),
			label: 'Async',
			arguments: [],
			async: true,
			compile: () => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
			rules: { min: minimum },
		})
		const copy = original.metadata({ description: 'Updated' })

		expect(copy).toBeInstanceOf(Type)
		expect(copy.async).toBe(true)
		expect(copy.rules.min).toBe(minimum)
		expect(copy.describe()).toEqual({ ...original.describe(), description: 'Updated' })
		expect(await copy.compile()(37, new ValidationContext(true))).toEqual({ valid: true, value: '37' })
	})

	it('declares composite bound capability while preserving generic child values', async () => {
		type Authoring = <Value, Async extends boolean>(
			child: Schema<Value, Record<never, never>, Async>,
		) => SchemaChain<Value, Record<never, never>, Async>
		let declarations = 0
		const composite = Type.composite<Authoring>(
			{
				guarantee: Guarantee.none(),
				arguments: [Argument.schema<unknown, boolean>()],
				async: false,
				compile:
					<Value, Async extends boolean>(
						child: Schema<Value, Record<never, never>, Async>,
					): ValidatorFn<Value, boolean> =>
					(value, ctx) =>
						ctx.run(child, value),
			},
			(child) => {
				declarations += 1
				return child.async
			},
		)
		const copied = composite.metadata({ label: 'Composite' })
		const factory = copied.use('delegate')
		expect(composite).toBeInstanceOf(Type)
		expect(composite).toBeInstanceOf(Rule)
		expect(composite.async).toBe(false)
		expect(composite.describe()).toEqual({ arguments: [Argument.schema<unknown, boolean>().describe()] })
		expect(declarations).toBe(0)

		const sync = Type.from<SchemaFactory<string, [], false>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value).trim()),
		}).use('sync')()
		const deferred = Type.from<SchemaFactory<number, [], true>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: true,
			compile: () => async (value, ctx) => ctx.valid(Number(await Promise.resolve(value)) + 1),
		}).use('deferred')()
		const uncertain = Type.from<SchemaFactory<number, [], boolean>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(Number(value)),
		}).use('uncertain')()
		const synchronous = factory(sync)
		const asynchronous = factory(deferred)
		const indeterminate = factory(uncertain)
		expectTypeOf<typeof synchronous.async>().toEqualTypeOf<false>()
		expectTypeOf<ReturnType<typeof synchronous.assert>>().toEqualTypeOf<string>()
		expectTypeOf<typeof asynchronous.async>().toEqualTypeOf<true>()
		expectTypeOf<typeof asynchronous.validate>().toEqualTypeOf<never>()
		expectTypeOf<Awaited<ReturnType<typeof asynchronous.assertAsync>>>().toEqualTypeOf<number>()
		expectTypeOf<typeof indeterminate.async>().toEqualTypeOf<boolean>()
		expectTypeOf<typeof indeterminate.validate>().toEqualTypeOf<never>()
		expect(declarations).toBe(3)
		expect(synchronous.async).toBe(false)
		expect(synchronous.assert(' text ')).toBe('text')
		expect(asynchronous.async).toBe(true)
		expect(await asynchronous.assertAsync('5')).toBe(6)
		expect(await indeterminate.assertAsync('7')).toBe(7)
	})

	it('does not promote composite capability for available but unapplied async Rules', async () => {
		const deferred = Rule.from<UseFactory<string, [], true>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: true,
			compile: () => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
		})
		const composite = Type.composite<TypeAuthoring<string, [], false, { deferred: typeof deferred }>>(
			{
				guarantee: Guarantee.none(),
				arguments: [],
				async: false,
				rules: { deferred },
				compile: () => (value, ctx) => ctx.valid(String(value)),
			},
			() => false,
		)
		const base = composite.use('text')()
		const attached = base.deferred()
		expectTypeOf<typeof base.async>().toEqualTypeOf<false>()
		expectTypeOf<typeof attached.async>().toEqualTypeOf<true>()
		expect(base.async).toBe(false)
		expect(base.assert('text')).toBe('text')
		expect(attached.async).toBe(true)
		expect(await attached.assertAsync('text')).toBe('text')
	})

	it('propagates composite capability failures before compiling its validator', () => {
		const failure = new Error('Cannot declare capability')
		let compilations = 0
		const composite = Type.composite<SchemaFactory<string, [], false>>(
			{
				guarantee: Guarantee.none(),
				arguments: [],
				async: false,
				compile: () => {
					compilations += 1
					return (value, ctx) => ctx.valid(String(value))
				},
			},
			() => {
				throw failure
			},
		)
		const factory = composite.metadata({ label: 'Copy' }).use('failure')
		expect(compilations).toBe(0)
		expect(() => factory()).toThrow(failure)
		expect(compilations).toBe(0)
	})

	it('preserves generic child-dependent Type authoring and definition knowledge through metadata', () => {
		type Delegate = <Value>(
			child: Schema<Value, Record<never, never>, false>,
		) => Schema<Value, Record<never, never>, false>
		const original = Type.from<Delegate>({
			arguments: [Argument.schema()],
			async: false,
			guarantee: Guarantee.none(),
			compile:
				<Value>(child: Schema<Value, Record<never, never>, false>): ValidatorFn<Value, false> =>
				(value, ctx) =>
					ctx.run(child, value),
		})
		const copy = original.metadata({ label: 'Copied' })
		const number = Type.from<SchemaFactory<number, [], false>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(Number(value)),
		}).use('number')()
		const text = Type.from<SchemaFactory<string, [], false>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		}).use('text')()
		const author = copy.use('delegate')
		const numeric = author(number)
		const textual = author(text)

		expectTypeOf<typeof numeric>().toEqualTypeOf<Schema<number, Record<never, never>, false>>()
		expectTypeOf<typeof textual>().toEqualTypeOf<Schema<string, Record<never, never>, false>>()
		expect(copy.guarantee).toBe(original.guarantee)
		expect(numeric.validate('42')).toEqual({ valid: true, value: 42 })
		expect(textual.validate(42)).toEqual({ valid: true, value: '42' })
		expect('guarantee' in copy.describe()).toBe(false)
	})

	it('preserves generic Type authoring and Guarantee identity while binding knowledge once', () => {
		type LiteralAuthoring = <const Value extends string>(
			value: Value,
		) => SchemaChain<Value, Record<never, never>, false>
		let proofs = 0
		const original = Type.from<LiteralAuthoring>({
			label: 'Literal',
			arguments: [Argument.string()],
			async: false,
			compile: (value) => (_input, ctx) => ctx.valid(value),
			guarantee: Guarantee.finite((value) => {
				proofs += 1
				return [value]
			}),
		})
		const copy = original.metadata({ label: 'Copy' }).metadata({ description: 'Constant output' })
		expect(proofs).toBe(0)
		const schema = copy.use('literal')('hey')
		expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<'hey'>()
		expect(copy.guarantee).toBe(original.guarantee)
		expect(proofs).toBe(1)
		expect(schema.assert('ignored')).toBe('hey')
		expect('guarantee' in copy.describe()).toBe(false)
		expect(schema.describe()).toEqual({ type: 'literal', arguments: ['hey'] })
	})

	it('retains arbitrary-subject schemas in validation-only child arguments and composite delegation', () => {
		const literalArgument = Argument.string()
		const validator = new Validator<string, [value: string], false, string>(
			(value) => (_input, ctx) => ctx.valid(value),
			false,
			Guarantee.compare((value) => (provided: string) => value === provided),
		)
		const child = Schema.from({ type: 'data', validator, arguments: [literalArgument.value('hey')] })
		const argument = Argument.schema<string>().value(child)
		expect(argument.value).toBe(child)
		type Delegating = (
			child: Schema<string, Record<never, never>, false>,
		) => SchemaChain<string, Record<never, never>, false>
		const composite = Type.composite<Delegating>(
			{
				guarantee: Guarantee.none(),
				arguments: [Argument.schema<string>()],
				async: false,
				compile: (child) => (value, ctx) => ctx.run(child, value),
			},
			(child) => child.async,
		)
		expect(composite.use('delegate')(child).assert('ignored')).toBe('hey')
	})
}
