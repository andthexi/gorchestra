import type { Arguments } from '../argument/index.js'
import type { ArgumentDescription, Metadata, ValidationResult } from '../shared.js'
import type { Schema } from './index.js'

export type RuleLike = {
	readonly compile: (...args: never[]) => Schema<unknown>
	readonly guarantee?: ((...parameters: never[]) => boolean) | undefined
	describe(this: void): { label?: string; description?: string; arguments?: ArgumentDescription[] }
}
export type Binding = { type: string; definition: RuleLike; arguments: readonly unknown[]; descriptors: Arguments }
export type RuleApplication = {
	type: string
	arguments: readonly unknown[]
	schema: Schema<unknown>
	definition: RuleLike
}
export type SchemaState = {
	readonly validator: (value: unknown) => ValidationResult<unknown>
	readonly rules: Readonly<Record<string, RuleLike>>
	readonly applications: readonly RuleApplication[]
	readonly domain?: readonly unknown[]
	readonly metadata: Metadata
	readonly binding?: Binding
	readonly comparison?: { readonly definition: RuleLike; readonly arguments: readonly unknown[] }
}
export type RuntimeRules = Readonly<Record<string, RuleLike>>
export const schemaState = new WeakMap<object, SchemaState>()
