import { normalizedArguments } from '../argument/index.js'
import type { Arguments, InferArguments } from '../argument/index.js'
import { check, isRecord } from '../argument/shared.js'
import { Rule } from '../rule/index.js'
import type { RuleDefinition, RuleDescription } from '../rule/index.js'
import { bindSchema, createSchema, Schema } from '../schema/index.js'
import type { RuntimeRules } from '../schema/state.js'
import type { AuthoredSchema, CompatibleRules, SchemaCheck, SchemaCreator, SchemaFactory } from '../schema/types.js'

function validRuntimeRules(value: unknown): boolean {
	if (!isRecord(value)) return false
	const schemaMembers = new Schema(() => true)
	return Object.keys(value).every((name) => !(name in schemaMembers) && value[name] instanceof Rule)
}

export class Type<
	Value,
	const Args extends Arguments = [],
	const Rules = Record<never, never>,
	Factory extends SchemaFactory = (...args: InferArguments<Args>) => AuthoredSchema<Value, Rules>,
> extends Rule<Value, Args> {
	readonly rules: Rules
	readonly #rawFactory: Factory
	readonly #runtimeRules: RuntimeRules

	private constructor(
		definition: RuleDefinition<Value, Args> & { rules?: Rules & CompatibleRules<NoInfer<Value>, Rules> },
		builder: (create: SchemaCreator<Rules>) => Factory,
	) {
		super(definition)
		const rules = definition.rules === undefined ? {} : definition.rules
		check(rules, validRuntimeRules, 'Invalid Type Rules or Schema member collision')
		this.rules = rules as Rules
		this.#runtimeRules = this.rules as unknown as RuntimeRules
		const create: SchemaCreator<Rules> = <Output>(check_: SchemaCheck) =>
			createSchema<Output, Rules>(check_, this.#runtimeRules)
		const produced = builder(create)
		check(produced, (input) => typeof input === 'function', 'Composite factory must be a function')
		this.#rawFactory = produced
	}

	compile(name: string): Factory {
		check(name, (input) => typeof input === 'string', 'Type identity must be a string')
		return new Proxy(this.#rawFactory, {
			apply: (target, receiver, supplied: unknown[]) => {
				const args = normalizedArguments(supplied, this.arguments, 'Type')
				const source = Reflect.apply(target, receiver, args) as Schema<unknown, unknown>
				check(source, (input) => input instanceof Schema, 'Type factory must return a Schema')
				return bindSchema(
					source,
					this.#runtimeRules,
					{ type: name, arguments: args, descriptors: this.arguments },
					(value) => this.validate(value as Value, args as InferArguments<Args>),
				)
			},
		})
	}

	override describe(): RuleDescription & { rules?: Record<string, RuleDescription> } {
		const rules = Object.fromEntries(
			Object.entries(this.#runtimeRules).map(([key, rule]) => [key, rule.describe()]),
		)
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}

	static primitive<Value, const Args extends Arguments = [], const Rules = Record<never, never>>(
		definition: RuleDefinition<Value, Args> & { rules?: Rules & CompatibleRules<NoInfer<Value>, Rules> },
	): Type<Value, Args, Rules, (...args: InferArguments<Args>) => AuthoredSchema<Value, Rules>> {
		return new Type(
			definition,
			(create) =>
				(..._args: InferArguments<Args>) =>
					create<Value>(() => true),
		)
	}

	static composite<
		Value,
		const Args extends Arguments = [],
		const Rules = Record<never, never>,
		Factory extends (...args: InferArguments<Args>) => Schema<NoInfer<Value>, unknown> = (
			...args: InferArguments<Args>
		) => Schema<NoInfer<Value>, unknown>,
	>(
		definition: RuleDefinition<Value, Args> & { rules?: Rules & CompatibleRules<NoInfer<Value>, Rules> } & {
			factory: (
				create: SchemaCreator<NoInfer<Rules>>,
			) => Factory &
				((...args: InferArguments<Args>) => AuthoredSchema<NoInfer<Value>, NoInfer<Rules>>) &
				(ReturnType<Factory> extends Promise<unknown> ? never : unknown)
		},
	): Type<Value, Args, Rules, Factory> {
		check(definition.factory, (input) => typeof input === 'function', 'Composite Type requires a factory')
		return new Type(definition, definition.factory)
	}
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('allows Rule names matching former Schema operation names', () => {
		const rule = new Rule({ validate: (_value: string) => true })
		const type = Type.primitive({
			rules: { bind: rule, applyRule: rule },
			validate: (_value: string) => true,
		})
		const schema = type.compile('text')()

		expect(schema.bind().describe()).toEqual({ type: 'text', rules: [{ type: 'bind' }] })
		expect(schema.applyRule().describe()).toEqual({ type: 'text', rules: [{ type: 'applyRule' }] })
	})
}
