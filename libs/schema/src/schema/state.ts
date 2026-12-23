import type { Arguments } from '../argument/index.js'
import type { ArgumentDescription, Metadata, ValidationResult } from '../shared.js'
import type { Schema } from './index.js'

export type RuleLike = {
	readonly compile: (...args: never[]) => Schema<unknown>
	describe(this: void): { label?: string; description?: string; arguments?: ArgumentDescription[] }
}
export type Binding = { type: string; arguments: readonly unknown[]; descriptors: Arguments }
export type RuleApplication = { type: string; arguments: readonly unknown[]; schema: Schema<unknown> }
export type SchemaState = {
	readonly validator: (value: unknown) => ValidationResult<unknown>
	readonly rules: Readonly<Record<string, RuleLike>>
	readonly applications: readonly RuleApplication[]
	readonly metadata: Metadata
	readonly binding?: Binding
}
export type RuntimeRules = Readonly<Record<string, RuleLike>>
export const schemaState = new WeakMap<object, SchemaState>()
