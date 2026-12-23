import type { Arguments } from '../argument/index.js'
import { check, checkedDescriptor } from '../argument/shared.js'
import type { Schema } from '../schema/index.js'
import type { Metadata, RuleDescription } from '../shared.js'

export type RuleCompare = (required: readonly unknown[], provided: readonly unknown[]) => boolean
export type RuleCompiler = (...args: never[]) => Schema<unknown>
export type RuleState = { readonly arguments: Arguments; readonly metadata: Metadata }
const ruleState = new WeakMap<object, RuleState>()

export function runtimeRule(rule: object): RuleState {
	return check<RuleState>(ruleState.get(rule), (input) => input !== undefined, 'Invalid Rule state')
}

export class RuleRuntime<
	Compiler extends RuleCompiler,
	Comparison extends (...parameters: never[]) => boolean = RuleCompare,
> {
	readonly compile: Compiler
	readonly guarantee: Comparison | undefined

	protected constructor(definition: {
		readonly compile: Compiler
		readonly guarantee?: Comparison
		readonly arguments: Arguments
		readonly metadata: Metadata
	}) {
		check(definition.compile, (input) => typeof input === 'function', 'Rule compiler must be a function')
		let optional = false
		for (const argument of definition.arguments) {
			const descriptor = checkedDescriptor(argument)
			if (descriptor.type === 'optional') optional = true
			else check(optional, (input) => input === false, 'Required argument follows an optional argument')
		}
		this.compile = definition.compile
		this.guarantee = definition.guarantee
		ruleState.set(this, { arguments: definition.arguments, metadata: definition.metadata })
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
