import type { Arguments, InferArguments } from '../argument/index.js'
import { check, isRecord, validDescriptorList } from '../argument/shared.js'
import type { TypeComparisonParameters, TypeGuarantee } from '../guarantee/index.js'
import { compileTypeGuarantee } from '../guarantee/shared.js'
import type { Compiler, Compiled, InferredRuleDefinition, ValidatorCompiler } from '../rule/index.js'
import { RuleRuntime } from '../rule/shared.js'
import { Schema } from '../schema/index.js'
import type { RuntimeRules } from '../schema/state.js'
import type { Metadata, RuleDescription, Validator } from '../shared.js'
import { compileTypeCallable, registerTypeRuntime, runtimeTypeRules } from './shared.js'

export type ValueOf<Instance> = Instance extends Schema<infer Value, unknown> ? Value : never
export type PlainCompiler<Authoring extends Compiler> = (
	...args: Parameters<Authoring>
) => Validator<ValueOf<ReturnType<Authoring>>>
export type Compatible<Authoring extends Compiler, Rules extends RuntimeRules> = {
	[Key in keyof Rules]: ValueOf<ReturnType<Authoring>> extends ValueOf<ReturnType<Rules[Key]['compile']>>
		? Rules[Key]
		: never
}
export type TypeDefinition<Authoring extends Compiler, Rules extends RuntimeRules> = Metadata & {
	arguments?: Arguments
	compile: PlainCompiler<Authoring>
	rules?: Rules
	guarantee?: TypeGuarantee<Parameters<Authoring>>
}
export type TypeFactoryGuarantee<Args extends Arguments> = {
	readonly guarantee?: TypeGuarantee<InferArguments<NoInfer<Args>>>
}

export class Type<Authoring extends Compiler, Rules extends RuntimeRules = Record<never, never>> extends RuleRuntime<
	Authoring,
	(...parameters: TypeComparisonParameters<Parameters<Authoring>>) => boolean
> {
	protected constructor(definition: TypeDefinition<Authoring, Rules>) {
		const descriptors = definition.arguments ?? []
		const rules = definition.rules ?? {}
		const compiledGuarantee = compileTypeGuarantee(definition.guarantee)
		const members = Schema.from(() => ({ valid: true, value: undefined }))
		check(
			rules,
			(input) =>
				isRecord(input) &&
				Object.keys(input).every((name) => !(name in members) && input[name] instanceof RuleRuntime),
			'Invalid Type Rules or Schema member collision',
		)
		const compile = new Proxy(definition.compile, {
			apply: (target, receiver, supplied: unknown[]) =>
				compileTypeCallable(
					target as ValidatorCompiler,
					descriptors,
					rules,
					this,
					compiledGuarantee.domain as ((arguments_: readonly unknown[]) => readonly unknown[]) | undefined,
					receiver,
					supplied,
				),
		}) as unknown as Authoring
		super({
			compile,
			...(compiledGuarantee.compare === undefined ? {} : { guarantee: compiledGuarantee.compare }),
			arguments: descriptors,
			metadata: {
				...(definition.label === undefined ? {} : { label: definition.label }),
				...(definition.description === undefined ? {} : { description: definition.description }),
			},
		})
		registerTypeRuntime(this, rules, descriptors)
	}

	static from<const Args extends Arguments = [], C extends ValidatorCompiler = ValidatorCompiler>(
		definition: Omit<InferredRuleDefinition<Args, C>, 'guarantee'> & TypeFactoryGuarantee<Args>,
	): Type<Compiled<C>>
	static from<Authoring extends Compiler>(
		definition: TypeDefinition<Authoring, Record<never, never>>,
	): Type<Authoring>
	static from<Authoring extends Compiler, Rules extends RuntimeRules>(
		definition: TypeDefinition<Authoring, Rules> & { rules: Rules & Compatible<Authoring, Rules> },
	): Type<Authoring, Rules>
	static from(definition: TypeDefinition<Compiler, RuntimeRules>): Type<Compiler, RuntimeRules> {
		check(definition.arguments ?? [], validDescriptorList, 'Invalid Type descriptors')
		return new Type(definition)
	}

	override describe(): RuleDescription & { rules?: Record<string, RuleDescription> } {
		const rules = Object.fromEntries(
			Object.entries(runtimeTypeRules(this)).map(([name, rule]) => [name, rule.describe()]),
		)
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}
}
