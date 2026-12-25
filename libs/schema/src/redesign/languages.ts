import type { Codec } from './codecs.js'
import type { Rule, SchemaAuthoring } from './rules.js'
import type { Type, TypeDescription } from './types.js'

type RegisteredType = Type<SchemaAuthoring, Record<string, Rule<SchemaAuthoring>>>
type CompiledLanguage<Types extends Record<string, RegisteredType>> = {
	[Name in keyof Types]: ReturnType<Types[Name]['author']>
}

export class Language<Types extends Record<string, RegisteredType>, Codecs extends Record<string, Codec>> {
	readonly #types: Readonly<Types>
	readonly #codecs: Readonly<Codecs>

	protected constructor(types: Types, codecs: Codecs) {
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
			Object.entries(types).map(([name, type]) => [name, type.author(name)]),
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
