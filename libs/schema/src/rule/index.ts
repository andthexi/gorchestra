import type { Arguments, InferArguments } from '../argument/index.js'
import { check, checkedDescriptor } from '../argument/shared.js'
import type { Schema } from '../schema/index.js'
import type { ArgumentDescription, Metadata, RuleDescription, ValidationResult, Validator } from '../shared.js'
import { registerRuleAccess, runtimeRule } from './shared.js'

export type Compiler = (...args: never[]) => Schema<unknown, unknown, boolean>
export type ValidatorCallback = (
	...parameters: never[]
) => ValidationResult<unknown> | PromiseLike<ValidationResult<unknown>>
export type ValidatorCompiler = (...args: never[]) => ValidatorCallback
export type ReturnValue<Returned> =
	Extract<Awaited<Returned>, { valid: true }> extends { value: infer Value } ? Value : never
export type Compiled<C extends ValidatorCompiler, OwnAsync extends boolean = false> = C extends (
	...args: infer Parameters
) => (...parameters: never[]) => infer Returned
	? (...args: Parameters) => Schema<ReturnValue<Returned>, Record<never, never>, OwnAsync>
	: never
export type RuleDefinition<C extends Compiler> = Metadata & {
	arguments?: Arguments
	async?: boolean
	compile: C
}
export type CallbackForMode<Async extends boolean> = Validator<unknown, Async>
export type InferredRuleDefinition<
	Args extends Arguments,
	C extends ValidatorCompiler,
	Async extends boolean = boolean,
> = Metadata & {
	async?: Async
	arguments?: Args
	compile: C & ((...args: NoInfer<InferArguments<Args>>) => CallbackForMode<Async>)
}
export type DefinitionForMode<
	Args extends Arguments,
	C extends ValidatorCompiler,
	Async extends boolean,
> = Async extends true
	? InferredRuleDefinition<Args, C, true> & { async: true }
	: InferredRuleDefinition<Args, C, false> & { async?: false }

export class Rule<C extends Compiler> {
	readonly #compile: C
	readonly #arguments: Arguments
	readonly #metadata: Metadata
	readonly #async: boolean

	static {
		registerRuleAccess({
			read: (rule) => {
				const instance = rule as Rule<Compiler>
				return {
					compile: instance.#compile as unknown as ValidatorCompiler,
					runtime: {
						arguments: instance.#arguments,
						metadata: instance.#metadata,
						async: instance.#async,
					},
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
		this.#async = definition.async === true
	}

	static from<const Args extends Arguments, C extends ValidatorCompiler>(
		definition: DefinitionForMode<Args, C, false>,
	): Rule<Compiled<C, false>>
	static from<const Args extends Arguments, C extends ValidatorCompiler>(
		definition: DefinitionForMode<Args, C, true>,
	): Rule<Compiled<C, true>>
	static from(
		definition: Metadata & { arguments?: Arguments; async?: boolean; compile: ValidatorCompiler },
	): Rule<Compiler> {
		return new Rule<Compiler>(definition as unknown as RuleDefinition<Compiler>)
	}

	describe(): RuleDescription {
		const runtime = runtimeRule(this)
		const arguments_: ArgumentDescription[] = runtime.arguments.map((argument) => checkedDescriptor(argument))
		return {
			...(runtime.metadata.label === undefined ? {} : { label: runtime.metadata.label }),
			...(runtime.metadata.description === undefined ? {} : { description: runtime.metadata.description }),
			...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
		}
	}
}
