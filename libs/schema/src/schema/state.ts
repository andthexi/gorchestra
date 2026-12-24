import type { Arguments } from '../argument/index.js'
import type { ArgumentDescription, Metadata, Validator } from '../shared.js'
import type { Schema } from './index.js'

export type RuleLike = {
	describe(this: void): { label?: string; description?: string; arguments?: ArgumentDescription[] }
}
export type Binding = { type: string; arguments: readonly unknown[]; descriptors: Arguments }
export type RuleApplication = {
	type: string
	arguments: readonly unknown[]
	descriptors: Arguments
	schema: Schema<unknown, unknown, boolean>
}
export type SchemaState = {
	readonly type: string
	readonly validator: Validator<unknown, boolean, boolean>
	readonly ownAsync: boolean
	readonly childAsync: boolean
	readonly async: boolean
	readonly rules: Readonly<Record<string, RuleLike>>
	readonly applications: readonly RuleApplication[]
	readonly metadata: Metadata
	readonly binding?: Binding
	readonly compiledArguments?: readonly unknown[]
}
export type RuntimeRules = Readonly<Record<string, RuleLike>>
