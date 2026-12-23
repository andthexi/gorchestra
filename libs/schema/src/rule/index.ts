import { argumentCapability } from '../argument/capability.js'
import type { Arguments, InferArguments } from '../argument/index.js'
import { checkedDescriptor, validDescriptorList, check, isRecord, validMetadataFields } from '../argument/shared.js'
import { Schema } from '../schema/index.js'
import type { Metadata, RuleDescription, Validator, ValidationResult } from '../shared.js'
import { registerRuleRuntime, runtimeRule } from './shared.js'

export type Compiler = (...args: never[]) => Schema<unknown, unknown, boolean>
export type ValidatorCallback = (
	...parameters: never[]
) => ValidationResult<unknown> | PromiseLike<ValidationResult<unknown>>
export type ValidatorCompiler = (...args: never[]) => ValidatorCallback
export type ReturnValue<Returned> =
	Extract<Awaited<Returned>, { valid: true }> extends { value: infer Value } ? Value : never
export type Compiled<C, Async extends boolean = false> = C extends (
	...args: infer Args
) => (...parameters: never[]) => infer Returned
	? (...args: Args) => Schema<ReturnValue<Returned>, Record<never, never>, Async>
	: never
export type RuleDefinition<C extends Compiler> = Metadata & { arguments?: Arguments; async?: boolean; compile: C }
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
	readonly compile: C

	protected constructor(definition: RuleDefinition<C>) {
		check(definition, validRuleDefinition, 'Invalid Rule definition or argument ordering')
		this.compile = definition.compile
		const metadata = {
			...(definition.label === undefined ? {} : { label: definition.label }),
			...(definition.description === undefined ? {} : { description: definition.description }),
		}
		registerRuleRuntime(this, definition.arguments ?? [], metadata, definition.async === true)
	}

	static from<const Args extends Arguments, C extends ValidatorCompiler>(
		definition: DefinitionForMode<Args, C, false>,
	): Rule<Compiled<C, false>>
	static from<const Args extends Arguments, C extends ValidatorCompiler>(
		definition: DefinitionForMode<Args, C, true>,
	): Rule<Compiled<C, true>>
	static from(definition: RuleDefinition<Compiler>): Rule<Compiler> {
		const async = definition.async === true
		const compile = new Proxy(definition.compile, {
			apply(target, receiver, args: unknown[]) {
				const validator = Reflect.apply(target, receiver, args) as Validator<unknown>
				check(validator, (value) => typeof value === 'function', 'Rule compiler must return a validator')
				return Schema.from(validator, async, argumentCapability(args, definition.arguments ?? []))
			},
		})
		return new Rule<Compiler>({ ...definition, compile })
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

function validRuleDefinition(value: unknown): boolean {
	if (!isRecord(value) || typeof value.compile !== 'function' || !validMetadataFields(value)) return false
	const args = value.arguments === undefined ? [] : value.arguments
	if (!validDescriptorList(args)) return false
	let optional = false
	for (const argument of args) {
		const descriptor = checkedDescriptor(argument)
		if (descriptor.type === 'optional') optional = true
		else if (optional) return false
	}
	return true
}
