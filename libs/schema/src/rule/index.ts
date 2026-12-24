import type { Arguments, InferArguments } from '../argument/index.js'
import { check, checkedDescriptor } from '../argument/shared.js'
import type { Schema } from '../schema/index.js'
import type { Metadata, RuleDescription, Validator } from '../shared.js'
import { registerRuleAccess, runtimeRule } from './shared.js'
import type { RuleGuarantee } from './shared.js'

export type Compiler = (...args: never[]) => Schema<unknown>
export type ValidatorCompiler = (...args: never[]) => Validator<unknown>
export type Compiled<C extends ValidatorCompiler> = C extends (...args: infer Args) => Validator<infer Value>
	? (...args: Args) => Schema<Value>
	: never
export type RuleDefinition<
	C extends Compiler,
	Comparison extends (...parameters: never[]) => boolean = RuleGuarantee,
> = Metadata & { arguments?: Arguments; compile: C; guarantee?: Comparison }
export type InferredRuleDefinition<Args extends Arguments, C extends ValidatorCompiler> = Metadata & {
	arguments?: Args
	compile: C & ((...args: InferArguments<Args>) => Validator<unknown>)
	guarantee?: (
		required: Readonly<InferArguments<NoInfer<Args>>>,
		provided: Readonly<InferArguments<NoInfer<Args>>>,
	) => boolean
}

export class RuleInstance<C extends Compiler, Comparison extends (...parameters: never[]) => boolean = RuleGuarantee> {
	readonly #compile: C
	readonly #arguments: Arguments
	readonly #metadata: Metadata
	readonly #guarantee: Comparison | undefined

	get guarantee(): Comparison | undefined {
		return this.#guarantee
	}

	static {
		registerRuleAccess({
			read: (rule) => {
				const instance = rule as RuleInstance<Compiler>
				return {
					compile: instance.#compile,
					runtime: {
						arguments: instance.#arguments,
						metadata: instance.#metadata,
						...(instance.#guarantee === undefined ? {} : { guarantee: instance.#guarantee }),
					},
				}
			},
		})
	}

	constructor(definition: RuleDefinition<C, Comparison>) {
		const args = definition.arguments ?? []
		let optional = false
		for (const argument of args) {
			const descriptor = checkedDescriptor(argument)
			if (descriptor.type === 'optional') optional = true
			else check(optional, (input) => input === false, 'Required Rule arguments cannot follow optional arguments')
		}
		this.#compile = definition.compile
		this.#arguments = args
		this.#metadata = {
			...(definition.label === undefined ? {} : { label: definition.label }),
			...(definition.description === undefined ? {} : { description: definition.description }),
		}
		this.#guarantee = definition.guarantee
	}

	describe(): RuleDescription {
		const runtime = runtimeRule(this)
		const arguments_ = runtime.arguments.map((argument) => checkedDescriptor(argument))
		return {
			...(runtime.metadata.label === undefined ? {} : { label: runtime.metadata.label }),
			...(runtime.metadata.description === undefined ? {} : { description: runtime.metadata.description }),
			...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
		}
	}
}

export type Rule<
	C extends Compiler,
	Comparison extends (...parameters: never[]) => boolean = RuleGuarantee,
> = RuleInstance<C, Comparison>

export interface RuleFactory {
	from<const Args extends Arguments = [], C extends ValidatorCompiler = ValidatorCompiler>(
		definition: InferredRuleDefinition<Args, C>,
	): Rule<
		Compiled<C>,
		(required: Readonly<InferArguments<Args>>, provided: Readonly<InferArguments<Args>>) => boolean
	>
}

export const Rule: RuleFactory = Object.assign(RuleInstance, {
	from<const Args extends Arguments = [], C extends ValidatorCompiler = ValidatorCompiler>(
		definition: InferredRuleDefinition<Args, C>,
	): Rule<
		Compiled<C>,
		(required: Readonly<InferArguments<Args>>, provided: Readonly<InferArguments<Args>>) => boolean
	> {
		return new RuleInstance<
			Compiled<C>,
			(required: Readonly<InferArguments<Args>>, provided: Readonly<InferArguments<Args>>) => boolean
		>({
			...definition,
			compile: definition.compile as unknown as Compiled<C>,
			arguments: definition.arguments ?? [],
		})
	},
})
