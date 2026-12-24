import type { Arguments } from '../argument/index.js'
import { check } from '../argument/shared.js'
import { Rule } from '../rule/index.js'
import type { Compiler, Compiled, InferredRuleDefinition, ValidatorCompiler } from '../rule/index.js'
import { ruleCompiler, runtimeRule } from '../rule/shared.js'
import { Schema } from '../schema/index.js'
import type { RuntimeRules } from '../schema/state.js'
import type { Metadata, RuleDescription, Validator } from '../shared.js'
import { registerTypeAccess, runtimeTypeRules } from './shared.js'

export type ValueOf<Instance> = Instance extends Schema<infer Value, unknown> ? Value : never
export type PlainCompiler<Authoring extends Compiler> = (
	...args: Parameters<Authoring>
) => Validator<ValueOf<ReturnType<Authoring>>>
export type Compatible<Authoring extends Compiler, Rules extends RuntimeRules> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer RuleCompiler>
		? ValueOf<ReturnType<Authoring>> extends ValueOf<ReturnType<RuleCompiler>>
			? Rules[Key]
			: never
		: never
}
export type TypeDefinition<Authoring extends Compiler, Rules extends RuntimeRules> = Metadata & {
	arguments?: Arguments
	compile: PlainCompiler<Authoring>
	rules?: Rules
}

export class Type<
	Authoring extends Compiler,
	Rules extends RuntimeRules = Record<never, never>,
> extends Rule<Authoring> {
	readonly #rules: Rules

	static {
		registerTypeAccess((type) => {
			const instance = type as Type<Compiler, RuntimeRules>
			return {
				rules: instance.#rules,
				arguments: runtimeRule(instance).arguments,
				compile: ruleCompiler(instance),
			}
		})
	}

	protected constructor(definition: TypeDefinition<Authoring, Rules>) {
		const descriptors = definition.arguments ?? []
		const rules = definition.rules ?? ({} as Rules)
		let optional = false
		for (const argument of descriptors) {
			const descriptor = argument.describe()
			if (descriptor.type === 'optional') optional = true
			else check(optional, (input) => input === false, 'Required Type arguments cannot follow optional arguments')
		}
		const members = Schema.from('', () => ({ valid: true, value: undefined }))
		for (const name of Object.keys(rules))
			check(
				name,
				(input) => typeof input === 'string' && !(input in members),
				'Rule names cannot collide with Schema members',
			)
		super({ ...definition, compile: definition.compile as unknown as Authoring })
		this.#rules = rules
	}

	static override from<const Args extends Arguments, C extends ValidatorCompiler>(
		definition: InferredRuleDefinition<Args, C>,
	): Type<Compiled<C>>
	static override from<Authoring extends Compiler>(
		definition: TypeDefinition<Authoring, Record<never, never>>,
	): Type<Authoring>
	static override from<Authoring extends Compiler, Rules extends RuntimeRules>(
		definition: TypeDefinition<Authoring, Rules> & { rules: Rules & Compatible<Authoring, Rules> },
	): Type<Authoring, Rules>
	static override from(definition: TypeDefinition<Compiler, RuntimeRules>): Type<Compiler, RuntimeRules> {
		return new Type(definition)
	}

	override describe(): RuleDescription & { rules?: Record<string, RuleDescription> } {
		const rules = Object.fromEntries(
			Object.entries(runtimeTypeRules(this)).map(([name, rule]) => [name, rule.describe()]),
		)
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}
}
