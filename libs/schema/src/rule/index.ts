import type { Arguments, InferArguments } from '../argument/index.js'
import { checkedDescriptor, validDescriptorList, check, isRecord, validMetadataFields } from '../argument/shared.js'
import { Schema } from '../schema/index.js'
import type { Metadata, RuleDescription, Validator } from '../shared.js'
import { registerRuleRuntime, runtimeRule } from './shared.js'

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
	readonly compile: C

	protected constructor(definition: RuleDefinition<C>) {
		check(definition, validRuleDefinition, 'Invalid Rule definition or argument ordering')
		this.compile = definition.compile
		const metadata = {
			...(definition.label === undefined ? {} : { label: definition.label }),
			...(definition.description === undefined ? {} : { description: definition.description }),
		}
		registerRuleRuntime(this, definition.arguments ?? [], metadata)
	}

	static from<const Args extends Arguments, C extends ValidatorCompiler>(
		definition: InferredRuleDefinition<Args, C>,
	): Rule<Compiled<C>> {
		const compile = new Proxy(definition.compile, {
			apply(target, receiver, args: unknown[]) {
				return Schema.from(Reflect.apply(target, receiver, args) as Validator<unknown>)
			},
		}) as unknown as Compiled<C>
		return new Rule<Compiled<C>>({ ...definition, compile })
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
