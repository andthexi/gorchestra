import type { InferArguments } from '../argument/index.js'
import type { Rule } from '../rule/index.js'
import type { ValidationError, ValidationResult } from '../shared.js'
import type { Schema } from './index.js'

export type SchemaCheck = (context: ValidationContext) => ValidationResult
export type ValidationContext = {
	readonly value: unknown
	collectErrors(errors: readonly ValidationError[], segment?: string | number): void
}
export type CompatibleRules<Value, Rules> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer Accepted, infer Args>
		? [Value] extends [Accepted]
			? Rule<Accepted, Args>
			: never
		: never
}
export type GeneratedRuleMethods<Value, Rules> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer _Accepted, infer Args>
		? (...args: InferArguments<Args>) => AuthoredSchema<Value, Rules>
		: never
}
export type AuthoredSchema<Value, Rules> = Schema<Value, Rules> & GeneratedRuleMethods<Value, Rules>
export type SchemaCreator<Rules> = <Value>(check: SchemaCheck) => AuthoredSchema<Value, Rules>
export type SchemaFactory = (...args: never[]) => unknown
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
