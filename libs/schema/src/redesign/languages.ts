import { PipeError, v } from 'valleyed'

import { type Codec } from './codecs.js'
import { type Rule } from './rules.js'
import { type RuleFactories, type Schema, type SchemaAuthoring, type SchemaDescription } from './schemas.js'
import { type Type, type TypeDescription } from './types.js'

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

	restore(description: SchemaDescription): Schema<unknown, Record<never, never>, boolean> {
		const restorePipe = v.discriminate(
			(v) => v?.type,
			Object.fromEntries(
				Object.entries(this.#types).map(([name, type]: [string, RegisteredType]) => [
					name,
					type.restorePipe(name, this).pipe((val) => {
						let schema = type
							.author(val.type)(...(val.arguments as never[]))
							.metadata({
								...(val.label === undefined ? {} : { label: val.label }),
								...(val.description === undefined ? {} : { description: val.description }),
							}) as Schema<unknown, RuleFactories<unknown>, boolean>
						for (const app of val.rules ?? []) {
							const rule = type.rules[app.type]
							if (!rule) return PipeError.root('rule is not available', app.type)
							const ruleSchema = rule
								.author(app.type)(...(app.arguments as never[]))
								.metadata({
									...(app.label === undefined ? {} : { label: app.label }),
									...(app.description === undefined ? {} : { description: app.description }),
								}) as Schema<unknown, RuleFactories<unknown>, boolean>
							schema = schema.chain(app.type, ruleSchema)
						}
						return schema
					}),
				]),
			),
		)

		return v.assert(restorePipe, description)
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
