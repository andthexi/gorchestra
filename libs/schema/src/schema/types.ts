import type { Rule } from '../rule/index.js'
import type { Schema } from './index.js'

export type GeneratedRuleMethods<Instance extends Schema<unknown, unknown>, Rules> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer Compiler, (...parameters: never[]) => boolean>
		? (...args: Parameters<Compiler>) => SchemaWithRules<Instance, Rules>
		: never
}
export type SchemaWithRules<Instance extends Schema<unknown, unknown>, Rules> = Instance &
	GeneratedRuleMethods<Instance, Rules>
export type AuthoredSchema<Value, Rules> = SchemaWithRules<Schema<Value, Rules>, Rules>
export type Infer<Instance> = Instance extends Schema<infer Value, unknown> ? ExpandValue<Value> : never
export type ExpandValue<Value, Seen = never> = Value extends
	string | number | bigint | boolean | symbol | null | undefined
	? Value
	: Value extends (...args: never[]) => unknown
		? Value
		: Value extends abstract new (...args: never[]) => unknown
			? Value
			: Value extends
						Date | RegExp | Error | ReadonlyMap<unknown, unknown> | ReadonlySet<unknown> | Promise<unknown>
				? Value
				: [Value] extends [Seen]
					? Value
					: Value extends object
						? { [Key in keyof Value]: ExpandValue<Value[Key], Seen | Value> } extends infer Expanded
							? Expanded extends Value
								? Expanded
								: Value
							: never
						: Value
