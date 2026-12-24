import type { Rule } from '../rule/index.js'
import type { Schema } from './index.js'

export type SchemaWithRules<Instance extends Schema<unknown, unknown>, Rules> = Instance & {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer Compiler>
		? (...args: Parameters<Compiler>) => SchemaWithRules<Instance, Rules>
		: never
}
export type Infer<Instance> = Instance extends Schema<infer Value, unknown> ? Value : never
