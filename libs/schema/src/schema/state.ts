import type { Arguments } from '../argument/index.js'
import type { ArgumentDescription, Metadata, ValidationExecution } from '../shared.js'
import type { Schema } from './index.js'

export type RuleLike = {
	readonly compile: (...args: never[]) => Schema<unknown, unknown, boolean>
	describe(this: void): { label?: string; description?: string; arguments?: ArgumentDescription[] }
}
export type Binding = { type: string; arguments: readonly unknown[]; descriptors: Arguments }
export type RuleApplication = { type: string; arguments: readonly unknown[]; schema: Schema<unknown, unknown, boolean> }
export type SchemaState = {
	readonly validator: (value: unknown, execution?: ValidationExecution<boolean>) => unknown
	readonly ownAsync: boolean
	readonly childAsync: boolean
	readonly async: boolean
	readonly rules: Readonly<Record<string, RuleLike>>
	readonly applications: readonly RuleApplication[]
	readonly metadata: Metadata
	readonly binding?: Binding
}
export type RuntimeRules = Readonly<Record<string, RuleLike>>
export const schemaState = new WeakMap<object, SchemaState>()
