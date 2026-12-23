import type { Arguments } from '../argument/index.js'
import { check } from '../argument/shared.js'
import type { Metadata } from '../shared.js'

export type RuleRuntime = { readonly arguments: Arguments; readonly metadata: Metadata }
const ruleRuntime = new WeakMap<object, RuleRuntime>()

export function registerRuleRuntime(rule: object, arguments_: Arguments, metadata: Metadata): void {
	ruleRuntime.set(rule, { arguments: arguments_, metadata })
}

export function runtimeRule(rule: object): RuleRuntime {
	return check<RuleRuntime>(ruleRuntime.get(rule), (input) => input !== undefined, 'Invalid Rule state')
}
