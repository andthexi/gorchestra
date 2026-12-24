import type { Arguments } from '../argument/index.js'
import type { ArgumentDescription, Metadata, ValidationResult } from '../shared.js'
import type { Schema } from './index.js'

export type RuleLike = {
	describe(this: void): { label?: string; description?: string; arguments?: ArgumentDescription[] }
}
export type Binding = { type: string; arguments: readonly unknown[]; descriptors: Arguments }
export type RuleApplication = {
	type: string
	arguments: readonly unknown[]
	descriptors: Arguments
	schema: Schema<unknown>
	definition: RuleLike
}
export type SchemaState = {
	readonly type: string
	readonly validator: (value: unknown) => ValidationResult<unknown>
	readonly rules: Readonly<Record<string, RuleLike>>
	readonly applications: readonly RuleApplication[]
	readonly domain?: readonly unknown[]
	readonly metadata: Metadata
	readonly binding?: Binding
	readonly comparison?: {
		readonly definition: object
		readonly arguments: readonly unknown[]
		readonly domain?: (arguments_: readonly unknown[]) => readonly unknown[]
		readonly compare?: (...parameters: never[]) => boolean
	}
	readonly compiledArguments?: readonly unknown[]
}
export type RuntimeRules = Readonly<Record<string, RuleLike & object>>
