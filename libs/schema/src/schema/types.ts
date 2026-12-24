import type { AnyAsync, ArgumentAsync } from '../argument/capability.js'
import type { Rule } from '../rule/index.js'
import type { Schema } from './index.js'

export type CompiledAsync<Compile extends (...args: never[]) => unknown> =
	ReturnType<Compile> extends Schema<unknown, unknown, infer Async> ? Async : false
export type AppliedAsync<Base extends boolean, Compile extends (...args: never[]) => unknown> =
	Base | CompiledAsync<Compile>
export type SchemaWithRules<
	Instance extends Schema<unknown, unknown, boolean>,
	Rules,
	Async extends boolean = Instance extends Schema<unknown, unknown, infer Capability> ? Capability : false,
> = Instance & GeneratedRuleMethods<Instance, Rules, Async>
export type GeneratedRuleMethods<Instance extends Schema<unknown, unknown, boolean>, Rules, Async extends boolean> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer Compile>
		? <const Supplied extends Parameters<Compile>>(
				...args: Supplied
			) => AuthoredSchema<
				Instance extends Schema<infer Value, unknown, boolean> ? Value : never,
				Rules,
				Async extends true
					? true
					: CompiledAsync<Compile> extends true
						? true
						: AnyAsync<ArgumentAsync<Supplied>> extends true
							? true
							: AnyAsync<Async | CompiledAsync<Compile> | ArgumentAsync<Supplied>>
			>
		: never
}
export type AuthoredSchema<Value, Rules, Async extends boolean = false> = SchemaWithRules<
	Schema<Value, Rules, Async>,
	Rules,
	Async
>
export type Infer<Instance> = Instance extends Schema<infer Value, unknown, boolean> ? ExpandValue<Value> : never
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
