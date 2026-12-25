import { Argument } from './arguments.js'
import { Rule, type RuleDefinition, type RuleDescription } from './rules.js'
import { type Metadata } from './utils.js'
import { ValidationContext } from './validators.js'

export type TypeDescription = RuleDescription & { rules?: Record<string, RuleDescription> }

export class Type<
	Value,
	Args extends unknown[],
	Async extends boolean,
	Rules extends Record<string, Rule<Value, never[], boolean>>,
> extends Rule<Value, Args, Async> {
	readonly #rules: Readonly<Rules>

	constructor({ rules, ...definition }: RuleDefinition<Value, Args, Async> & { rules: Readonly<Rules> }) {
		super(definition)
		this.#rules = { ...rules }
	}

	get rules(): Readonly<Rules> {
		return this.#rules
	}

	override metadata(metadata: Metadata): Type<Value, Args, Async, Rules> {
		const { arguments: _arguments, ...previous } = super.describe()
		return new Type<Value, Args, Async, Rules>({
			...previous,
			...metadata,
			compile: this.compile.bind(this),
			arguments: this.argumentDefinitions as RuleDefinition<Value, Args, Async>['arguments'],
			async: this.async,
			rules: this.#rules,
		})
	}

	override describe(): TypeDescription {
		const registry: Readonly<Record<string, Rule<Value, never[], boolean>>> = this.#rules
		const rules = Object.fromEntries(Object.entries(registry).map(([name, rule]) => [name, rule.describe()]))
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const minimum = new Rule<string, [minimum: number], false>({
		label: 'Minimum length',
		arguments: [Argument.number({ label: 'Minimum' })],
		async: false,
		compile: (minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too short'] }]),
	})

	it('inherits Rule behavior and describes its available Rules without applying them', () => {
		const deferred = new Rule<string, [], true>({
			label: 'Deferred',
			arguments: [],
			async: true,
			compile: () => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
		})
		const type = new Type<string, [], false, { min: typeof minimum; deferred: typeof deferred }>({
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
			errors: [{ path: [], messages: ['Too short'] }],
		})
	})

	it('preserves its Rules, arguments, compiler, and capability across metadata copies', () => {
		const original = new Type<string, [prefix: string], false, { min: typeof minimum }>({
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
		const type = new Type<string, [], false, typeof registry>({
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
		const type = new Type<string, [], false, Record<never, never>>({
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

	it('preserves its own async declaration and async compiler on metadata copies', async () => {
		const original = new Type<string, [], true, { min: typeof minimum }>({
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
