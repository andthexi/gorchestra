import type { Codec } from './codecs.js'
import type { Rule } from './rules.js'
import { Schema, type RuleFactories } from './schemas.js'
import type { Type, TypeDescription } from './types.js'

type RegisteredType = Type<unknown, never[], boolean, Record<string, Rule<unknown, never[], boolean>>>

type CompiledRules<Value, Rules extends Record<string, Rule<Value, never[], boolean>>> = {
	[Name in keyof Rules]: Rules[Name] extends Rule<Value, infer Args, infer Async>
		? (
				...args: Args
			) => [Async] extends [false]
				? Schema<Value, Record<never, never>, false>
				: [Async] extends [true]
					? Schema<Value, Record<never, never>, true>
					: Schema<Value, Record<never, never>, boolean>
		: never
}

type CompiledLanguage<Types extends Record<string, RegisteredType>> = {
	[Name in keyof Types]: Types[Name] extends Type<infer Value, infer Args, infer Async, infer Rules>
		? (...args: Args) => ReturnType<typeof Schema.from<Value, Args, Async, CompiledRules<Value, Rules>>>
		: never
}

export class Language<Types extends Record<string, RegisteredType>, Codecs extends Record<string, Codec>> {
	readonly #types: Readonly<Types>
	readonly #codecs: Readonly<Codecs>

	private constructor(types: Types, codecs: Codecs) {
		this.#types = { ...types }
		this.#codecs = { ...codecs }
	}

	static from<
		const Types extends Record<string, RegisteredType>,
		const Codecs extends Record<string, Codec>,
	>(definition: { types: Types; codecs: Codecs }): Language<Types, Codecs> {
		return new Language(definition.types, definition.codecs)
	}

	compile(): CompiledLanguage<Types> {
		const types: Readonly<Record<string, RegisteredType>> = this.#types
		return Object.fromEntries(
			Object.entries(types).map(([name, type]) => {
				const rules: RuleFactories<unknown> = Object.fromEntries(
					Object.entries(type.rules).map(([ruleName, rule]) => {
						const definition = rule as Rule<unknown, unknown[], boolean>
						return [
							ruleName,
							(...args: unknown[]) =>
								Schema.from({
									type: ruleName,
									validator: definition,
									arguments: definition.bindArguments(...args),
									rules: {},
								}),
						]
					}),
				)
				const definition = type as Type<
					unknown,
					unknown[],
					boolean,
					Record<string, Rule<unknown, never[], boolean>>
				>
				return [
					name,
					(...args: unknown[]) =>
						Schema.from<unknown, unknown[], boolean, Record<never, never>>({
							type: name,
							validator: definition,
							arguments: definition.bindArguments(...args),
							rules,
						}),
				]
			}),
		) as CompiledLanguage<Types>
	}

	describe(): { types: Record<string, TypeDescription> } {
		const types: Readonly<Record<string, RegisteredType>> = this.#types
		return { types: Object.fromEntries(Object.entries(types).map(([name, type]) => [name, type.describe()])) }
	}

	encode<Name extends keyof Codecs & string>(value: unknown, codec: Name): { codec: Name; value: string } {
		if (!Object.hasOwn(this.#codecs, codec)) throw new Error('Unknown Codec')
		return { codec, value: this.#codecs[codec].encode(value) }
	}

	decode<Name extends keyof Codecs & string>(encoding: { codec: Name; value: string }): unknown {
		if (!Object.hasOwn(this.#codecs, encoding.codec)) throw new Error('Unknown Codec')
		return this.#codecs[encoding.codec].decode(encoding.value)
	}
}
