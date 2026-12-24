import type { Arguments } from '../argument/index.js'
import { check } from '../argument/shared.js'
import type { Metadata } from '../shared.js'
import type { Compiler, Rule, ValidatorCompiler } from './index.js'

export type RuleRuntime = {
	readonly arguments: Arguments
	readonly metadata: Metadata
	readonly async: boolean
}
type RuleAccess = {
	read(rule: object): { readonly compile: ValidatorCompiler; readonly runtime: RuleRuntime }
}
let ruleAccess: RuleAccess | undefined

export function registerRuleAccess(access: {
	read(rule: object): { readonly compile: ValidatorCompiler; readonly runtime: RuleRuntime }
}): void {
	ruleAccess = access
}

export function ruleCompiler<C extends Compiler>(rule: Rule<C>): ValidatorCompiler {
	return check<ValidatorCompiler>(
		ruleAccess?.read(rule).compile,
		(input) => typeof input === 'function',
		'Invalid Rule compiler',
	)
}

export function runtimeRule(rule: object): RuleRuntime {
	return check<RuleRuntime>(ruleAccess?.read(rule).runtime, (input) => input !== undefined, 'Invalid Rule state')
}
