import type { Arguments } from '../argument/index.js'
import type { ArgumentDescription, ValidationError, ValidationResult } from '../shared.js'

export type RuleLike = {
	arguments: Arguments
	validate(this: void, value: unknown, args: readonly unknown[]): ValidationResult
	describe(this: void): { label?: string; description?: string; arguments?: ArgumentDescription[] }
}
export type RuntimeRule = RuleLike
export type Binding = { type: string; arguments: readonly unknown[]; descriptors: Arguments }
export type RuleApplication = { type: string; arguments: readonly unknown[] }
export type SchemaState = {
	check: (context: {
		readonly value: unknown
		collectErrors(errors: readonly ValidationError[], segment?: string | number): void
	}) => ValidationResult
	readonly rules: Readonly<Record<string, RuleLike>>
	readonly applications: readonly RuleApplication[]
	metadata: { label?: string; description?: string }
	binding?: Binding
	typeValidate?: (value: unknown) => ValidationResult
}

export type RuntimeRules = Readonly<Record<string, RuleLike>>
export const schemaState = new WeakMap<object, SchemaState>()
