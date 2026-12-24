import type { Arguments, InferArguments } from '../argument/index.js'
import { check, checkedDescriptor } from '../argument/shared.js'
import type { Schema } from '../schema/index.js'
import type { Metadata, RuleDescription, Validator } from '../shared.js'
import { registerRuleAccess, runtimeRule } from './shared.js'

export type Compiler = (...args: never[]) => Schema<unknown>
export type ValidatorCompiler = (...args: never[]) => Validator<unknown>
export type Compiled<C extends ValidatorCompiler> = C extends (...args: infer Args) => Validator<infer Value>
	? (...args: Args) => Schema<Value>
	: never
export type RuleDefinition<C extends Compiler> = Metadata & { arguments?: Arguments; compile: C }
export type InferredRuleDefinition<Args extends Arguments, C extends ValidatorCompiler> = Metadata & {
	arguments?: Args
	compile: C & ((...args: InferArguments<Args>) => Validator<unknown>)
}

export class Rule<C extends Compiler> {
	readonly #compile: C
	readonly #arguments: Arguments
	readonly #metadata: Metadata

	static {
		registerRuleAccess({
			read: (rule) => {
				const instance = rule as Rule<Compiler>
				return {
					compile: instance.#compile,
					runtime: { arguments: instance.#arguments, metadata: instance.#metadata },
				}
			},
		})
	}

	protected constructor(definition: RuleDefinition<C>) {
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
	}

	static from<const Args extends Arguments, C extends ValidatorCompiler>(
		definition: InferredRuleDefinition<Args, C>,
	): Rule<Compiled<C>> {
		return new Rule<Compiled<C>>(definition as unknown as RuleDefinition<Compiled<C>>)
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
