import type { Arguments } from '../argument/index.js'
import { check } from '../argument/shared.js'
import type { Metadata, Validator } from '../shared.js'
import type { Compiler } from './index.js'

export type RuleGuarantee = (required: readonly unknown[], provided: readonly unknown[]) => boolean
export type RuleRuntime = {
	readonly arguments: Arguments
	readonly metadata: Metadata
	readonly guarantee?: RuleGuarantee
}
type RuleAccess = {
	read(rule: object): { readonly compile: Compiler; readonly runtime: RuleRuntime }
}
let ruleAccess: RuleAccess | undefined

export function registerRuleAccess(access: {
	read(rule: object): { readonly compile: Compiler; readonly runtime: RuleRuntime }
}): void {
	ruleAccess = access
}

export function ruleValidatorCompiler(rule: object): (...args: never[]) => Validator<unknown> {
	return check<(...args: never[]) => Validator<unknown>>(
		ruleAccess?.read(rule).compile,
		(input) => typeof input === 'function',
		'Invalid Rule compiler',
	)
}

export function runtimeRule(rule: object): RuleRuntime {
	return check<RuleRuntime>(ruleAccess?.read(rule).runtime, (input) => input !== undefined, 'Invalid Rule state')
}
