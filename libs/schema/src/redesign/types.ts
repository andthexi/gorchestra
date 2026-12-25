import { PipeError, v, type Pipe } from 'valleyed'

import { Argument, type ArgumentLanguage } from './arguments.js'
import { type ArgumentValues } from './argumentValues.js'
import { Rule, type RuleApplication, type RuleDefinition, type RuleDescription } from './rules.js'
import {
	Schema,
	type RuleFactories,
	type SchemaAuthoring,
	type SchemaFactory,
	type SchemaRules,
	type SchemaValue,
} from './schemas.js'
import { type Metadata } from './utils.js'
import { ValidationContext } from './validators.js'

export type TypeDescription = RuleDescription & { rules?: Record<string, RuleDescription> }
export type TypeApplication = Metadata & RuleApplication & { rules?: RuleApplication[] }

type RuleAuthors<Rules extends Record<string, Rule<SchemaAuthoring>>> = {
	[Name in keyof Rules]: ReturnType<Rules[Name]['author']>
}
export type TypeAuthoring<
	Value,
	Args extends unknown[],
	Async extends boolean,
	Rules extends Record<string, Rule<SchemaAuthoring>>,
> =
	RuleAuthors<Rules> extends infer Factories extends RuleFactories<Value>
		? SchemaFactory<Value, Args, Async, Factories>
		: never

type Compatible<Authoring extends SchemaAuthoring, Rules extends Record<string, Rule<SchemaAuthoring>>> = {
	[Name in keyof Rules]: Name extends keyof SchemaRules<ReturnType<Authoring>>
		? ReturnType<Rules[Name]['author']> extends SchemaRules<ReturnType<Authoring>>[Name]
			? Rules[Name]
			: never
		: never
}

export class Type<
	Authoring extends SchemaAuthoring,
	Rules extends Record<string, Rule<SchemaAuthoring>>,
> extends Rule<Authoring> {
	readonly #rules: Readonly<Rules>

	protected constructor({
		rules,
		...definition
	}: RuleDefinition<Authoring> & { rules: Rules & Compatible<Authoring, Rules> }) {
		super(definition)
		this.#rules = { ...rules }
	}

	static override from<Authoring extends SchemaAuthoring>(
		definition: RuleDefinition<Authoring> & { rules?: never },
	): Type<Authoring, Record<never, never>>
	static override from<Authoring extends SchemaAuthoring, Rules extends Record<string, Rule<SchemaAuthoring>>>(
		definition: RuleDefinition<Authoring> & { rules: Rules & Compatible<Authoring, Rules> },
	): Type<Authoring, Rules>
	static override from<Authoring extends SchemaAuthoring, Rules extends Record<string, Rule<SchemaAuthoring>>>(
		definition: RuleDefinition<Authoring> & { rules?: Rules & Compatible<Authoring, Rules> },
	): Type<Authoring, Rules> | Type<Authoring, Record<never, never>> {
		const { rules, ...base } = definition
		if (rules === undefined) return new Type<Authoring, Record<never, never>>({ ...base, rules: {} })
		return new Type<Authoring, Rules>({ ...base, rules })
	}

	get rules(): Readonly<Rules> {
		return this.#rules
	}

	override author(name: string): Authoring {
		const registry: Readonly<Record<string, Rule<SchemaAuthoring>>> = this.#rules
		const rules = Object.fromEntries(Object.entries(registry).map(([name, rule]) => [name, rule.author(name)]))
		return ((...args: Parameters<Authoring>) =>
			Schema.from({
				type: name,
				validator: this,
				arguments: this.bindArguments(...args) as unknown as ArgumentValues<Parameters<Authoring>>,
				rules: rules as unknown as RuleFactories<SchemaValue<ReturnType<Authoring>>>,
			})) as unknown as Authoring
	}

	override restorePipe(name: string, language: ArgumentLanguage) {
		return v.object({
			type: v.is(name),
			arguments: this.argumentsPipe(this.argumentDefinitions, language),
			rules: v
				.define<TypeApplication['rules'], TypeApplication['rules']>((val) => {
					const apps = val === undefined ? [] : val
					if (!Array.isArray(apps)) return apps
					const used = new Set<string>()
					for (const rule of apps) {
						if (typeof rule?.type !== 'string') return apps
						if (used.has(rule.type)) return PipeError.root('duplicate rule use', rule.type, rule.type)
						used.add(rule.type)
					}
					return apps
				})
				.pipe(
					v.array(
						v.discriminate(
							(v) => v?.type,
							Object.fromEntries(
								Object.entries(this.#rules).map(([name, rule]: [string, Rule<SchemaAuthoring>]) => [
									name,
									rule.restorePipe(name, language),
								]),
							),
						),
					),
				),
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}) as Pipe<TypeApplication, TypeApplication>
	}

	override metadata(metadata: Metadata): Type<Authoring, Rules> {
		const { arguments: _arguments, ...previous } = super.describe()
		return new Type<Authoring, Rules>({
			...previous,
			...metadata,
			compile: this.compile.bind(this),
			arguments: this.argumentDefinitions as unknown as RuleDefinition<Authoring>['arguments'],
			async: this.async,
			rules: this.#rules as Rules & Compatible<Authoring, Rules>,
		})
	}

	override describe(): TypeDescription {
		const registry: Readonly<Record<string, Rule<SchemaAuthoring>>> = this.#rules
		const rules = Object.fromEntries(Object.entries(registry).map(([name, rule]) => [name, rule.describe()]))
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const minimum = Rule.from<SchemaFactory<string, [minimum: number], false>>({
		label: 'Minimum length',
		arguments: [Argument.number({ label: 'Minimum' })],
		async: false,
		compile: (minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too short'] }]),
	})

	it('inherits Rule behavior and describes its available Rules without applying them', () => {
		const deferred = Rule.from<SchemaFactory<string, [], true>>({
			label: 'Deferred',
			arguments: [],
			async: true,
			compile: () => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
		})
		const type = Type.from<
			TypeAuthoring<string, [], false, { min: typeof minimum; deferred: typeof deferred }>,
			{ min: typeof minimum; deferred: typeof deferred }
		>({
			label: 'Text',
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
			rules: { min: minimum, deferred },
		})

		expect(type).toBeInstanceOf(Rule)
		expect(type.async).toBe(false)
		expect(type.rules.min).toBe(minimum)
		expect(type.rules.deferred).toBe(deferred)
		expect(type.describe()).toEqual({
			label: 'Text',
			rules: { min: minimum.describe(), deferred: deferred.describe() },
		})
		expect(type.compile()('x', new ValidationContext(false))).toEqual({ valid: true, value: 'x' })
		expect(type.rules.min.compile(3)('x', new ValidationContext(false))).toEqual({
			valid: false,
			error: expect.objectContaining({ errors: [{ path: [], messages: ['Too short'] }] }) as unknown,
		})
	})

	it('preserves its Rules, arguments, compiler, and capability across metadata copies', () => {
		const original = Type.from<
			TypeAuthoring<string, [prefix: string], false, { min: typeof minimum }>,
			{ min: typeof minimum }
		>({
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
		const type = Type.from<TypeAuthoring<string, [], false, typeof registry>, typeof registry>({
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
		const type = Type.from<TypeAuthoring<string, [], false, Record<never, never>>, Record<never, never>>({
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
	})

	it('creates a Type with an omitted Rule registry through its factory', () => {
		const type = Type.from<SchemaFactory<string, [], false>>({
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		})

		expect(type).toBeInstanceOf(Type)
		expect(type).toBeInstanceOf(Rule)
		expect(type.rules).toEqual({})
		expect(type.author('text')().validate(3)).toEqual({ valid: true, value: '3' })
		expect(type.metadata({ label: 'Text' }).describe()).toEqual({ label: 'Text' })
	})

	it('preserves its own async declaration and async compiler on metadata copies', async () => {
		const original = Type.from<TypeAuthoring<string, [], true, { min: typeof minimum }>, { min: typeof minimum }>({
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
}
