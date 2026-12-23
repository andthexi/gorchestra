import type { Arguments } from '../argument/index.js'
import { check } from '../argument/shared.js'
import type { Metadata } from '../shared.js'

export type RuleRuntime = { readonly arguments: Arguments; readonly metadata: Metadata; readonly async: boolean }
const ruleRuntime = new WeakMap<object, RuleRuntime>()

export function registerRuleRuntime(rule: object, arguments_: Arguments, metadata: Metadata, async: boolean): void {
	ruleRuntime.set(rule, { arguments: arguments_, metadata, async })
}

export function runtimeRule(rule: object): RuleRuntime {
	return check<RuleRuntime>(ruleRuntime.get(rule), (input) => input !== undefined, 'Invalid Rule state')
}
