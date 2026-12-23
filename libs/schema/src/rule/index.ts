import type { Arguments, InferArguments } from '../argument/index.js'
import { checkedDescriptor, validDescriptorList, check, isRecord, validMetadataFields } from '../argument/shared.js'
import type { Schema } from '../schema/index.js'
import type { Metadata, RuleDescription } from '../shared.js'
import { registerRuleRuntime, runtimeRule } from './shared.js'

export type Compiler = (...args: never[]) => Schema<unknown>
export type RuleDefinition<C extends Compiler> = Metadata & { arguments?: Arguments; compile: C }
export type InferredRuleDefinition<Args extends Arguments, C extends Compiler> = Metadata & {
	arguments?: Args
	compile: C & ((...args: InferArguments<Args>) => Schema<unknown>)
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

	static from<const Args extends Arguments, C extends Compiler>(
		definition: InferredRuleDefinition<Args, C>,
	): Rule<C> {
		return new Rule<C>(definition)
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
