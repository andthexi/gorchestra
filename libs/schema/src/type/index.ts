import type { Arguments } from '../argument/index.js'
import { check } from '../argument/shared.js'
import type { CompiledTypeGuarantee, TypeGuarantee } from '../guarantee/index.js'
import { compileTypeGuarantee } from '../guarantee/shared.js'
import type { Compiler, Compiled, ValidatorCompiler } from '../rule/index.js'
import { RuleInstance } from '../rule/index.js'
import { runtimeRule } from '../rule/shared.js'
import { Schema } from '../schema/index.js'
import type { RuntimeRules } from '../schema/state.js'
import type { Metadata, RuleDescription, Validator } from '../shared.js'
import { registerTypeAccess, runtimeTypeRules } from './shared.js'
import type { InferredTypeDefinition, TypeComparison, TypeRuntime } from './shared.js'

export type ValueOf<Instance> = Instance extends Schema<infer Value, unknown> ? Value : never
export type PlainCompiler<Authoring extends Compiler> = (
	...args: Parameters<Authoring>
) => Validator<ValueOf<ReturnType<Authoring>>>
export type Compatible<Authoring extends Compiler, Rules extends RuntimeRules> = {
	[Key in keyof Rules]: Rules[Key] extends RuleInstance<infer RuleCompiler, infer _Comparison>
		? ValueOf<ReturnType<Authoring>> extends ValueOf<ReturnType<RuleCompiler>>
			? Rules[Key]
			: never
		: never
}
export type TypeDefinition<Authoring extends Compiler, Rules extends RuntimeRules> = Metadata & {
	arguments?: Arguments
	compile: PlainCompiler<Authoring>
	rules?: Rules
	guarantee?: TypeGuarantee<Parameters<Authoring>>
}

export class Type<Authoring extends Compiler, Rules extends RuntimeRules = Record<never, never>> extends RuleInstance<
	Authoring,
	TypeComparison<Authoring>
> {
	readonly #rules: Rules
	readonly #guarantee: CompiledTypeGuarantee<Parameters<Authoring>>
	readonly #validatorCompile: PlainCompiler<Authoring>

	static {
		registerTypeAccess((type) => {
			const instance = type as Type<Compiler, RuntimeRules>
			const runtime = runtimeRule(instance)
			const guarantee = instance.#guarantee
			return {
				rules: instance.#rules,
				arguments: runtime.arguments,
				compile: instance.#validatorCompile as unknown as Compiler,
				...(runtime.guarantee === undefined ? {} : { ruleGuarantee: runtime.guarantee }),
				guarantee: {
					...(guarantee.domain === undefined ? {} : { domain: guarantee.domain }),
					...(guarantee.compare === undefined ? {} : { compare: guarantee.compare }),
				} as CompiledTypeGuarantee<readonly unknown[]>,
			} satisfies TypeRuntime
		})
	}

	protected constructor(definition: TypeDefinition<Authoring, Rules>) {
		const descriptors = definition.arguments ?? []
		const rules = definition.rules ?? ({} as Rules)
		const guarantee = compileTypeGuarantee(definition.guarantee)
		const members = Schema.from('', () => ({ valid: true, value: undefined }))
		for (const name of Object.keys(rules))
			check(
				name,
				(input) => typeof input === 'string' && !(input in members),
				'Rule names cannot collide with Schema members',
			)
		super({
			compile: definition.compile as unknown as Authoring,
			...(guarantee.compare === undefined ? {} : { guarantee: guarantee.compare }),
			arguments: descriptors,
			...(definition.label === undefined ? {} : { label: definition.label }),
			...(definition.description === undefined ? {} : { description: definition.description }),
		})
		this.#rules = rules
		this.#guarantee = guarantee
		this.#validatorCompile = definition.compile
	}

	static from<const Args extends Arguments = [], C extends ValidatorCompiler = ValidatorCompiler>(
		definition: InferredTypeDefinition<Args, C>,
	): Type<Compiled<C>>
	static from<Authoring extends Compiler>(
		definition: TypeDefinition<Authoring, Record<never, never>>,
	): Type<Authoring>
	static from<Authoring extends Compiler, Rules extends RuntimeRules>(
		definition: TypeDefinition<Authoring, Rules> & { rules: Rules & Compatible<Authoring, Rules> },
	): Type<Authoring, Rules>
	static from(definition: TypeDefinition<Compiler, RuntimeRules>): Type<Compiler, RuntimeRules> {
		return new Type(definition)
	}

	override describe(): RuleDescription & { rules?: Record<string, RuleDescription> } {
		const rules = Object.fromEntries(
			Object.entries(runtimeTypeRules(this)).map(([name, rule]) => [name, rule.describe()]),
		)
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}
}
