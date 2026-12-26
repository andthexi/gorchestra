import { v } from 'valleyed'

import type { Codec } from './codecs.js'
import type { Acceptance } from './guarantees.js'
import type { RuleInstance } from './rules.js'
import { Schema } from './schemas.js'
import type { SchemaDescription } from './schemas.js'
import type { Type, TypeDescription, TypeInstance } from './types.js'
import type { Use, UseDescription, UseFactories } from './uses.js'
import { assertPipe } from './utils.js'

type CompiledLanguage<Types extends Record<string, TypeInstance>> = {
	[Name in keyof Types]: ReturnType<Types[Name]['use']>
}

export class Language<Types extends Record<string, TypeInstance>, Codecs extends Record<string, Codec>> {
	readonly #types: Readonly<Types>
	readonly #codecs: Readonly<Codecs>

	protected constructor(types: Types, codecs: Codecs) {
		this.#types = { ...types }
		this.#codecs = { ...codecs }
	}

	static from<
		const Types extends Record<string, TypeInstance>,
		const Codecs extends Record<string, Codec>,
	>(definition: {
		types: Types & { [Name in keyof Types]: Types[Name] extends Type<infer _Authoring> ? Types[Name] : never }
		codecs: Codecs
	}): Language<Types, Codecs> {
		return new Language(definition.types, definition.codecs)
	}

	compile(): CompiledLanguage<Types> {
		const types: Readonly<Record<string, TypeInstance>> = this.#types
		return Object.fromEntries(
			Object.entries(types).map(([name, type]) => [name, type.use(name)]),
		) as CompiledLanguage<Types>
	}

	describe(): { types: Record<string, TypeDescription> } {
		const types: Readonly<Record<string, TypeInstance>> = this.#types
		return { types: Object.fromEntries(Object.entries(types).map(([name, type]) => [name, type.describe()])) }
	}

	#schema(
		type: TypeInstance,
		description: SchemaDescription,
		schema: Schema<unknown, UseFactories<unknown>, boolean, Acceptance<unknown>> = type
			.use(description.type)(...(description.arguments as never[]))
			.metadata({
				...(description.label === undefined ? {} : { label: description.label }),
				...(description.description === undefined ? {} : { description: description.description }),
			}) as Schema<unknown, UseFactories<unknown>, boolean, Acceptance<unknown>>,
	): Schema<unknown, UseFactories<unknown>, boolean, Acceptance<unknown>> {
		for (const use of description.uses ?? []) {
			const rule = type.rules[use.type]
			if (!rule) throw new Error('Use is not available')
			schema = schema.chain(use.type, this.#use(rule, use)) as unknown as Schema<
				unknown,
				UseFactories<unknown>,
				boolean,
				Acceptance<unknown>
			>
		}
		return schema
	}

	#use(rule: RuleInstance, description: UseDescription): Use<unknown, boolean, never> {
		const use = rule
			.use(description.type)(...(description.arguments as never[]))
			.metadata({
				...(description.label === undefined ? {} : { label: description.label }),
				...(description.description === undefined ? {} : { description: description.description }),
			})
		return use instanceof Schema
			? this.#schema(
					rule as TypeInstance,
					description,
					use as Schema<unknown, UseFactories<unknown>, boolean, Acceptance<unknown>>,
				)
			: use
	}

	restore(description: SchemaDescription): Schema<unknown, Record<never, never>, boolean, Acceptance<unknown>> {
		const pipe = v.discriminate(
			(value) => value?.type,
			Object.fromEntries(
				Object.entries(this.#types).map(([name, type]: [string, TypeInstance]) => [
					name,
					type.restorePipe(name, this).pipe((value) => this.#schema(type, value)),
				]),
			),
		)
		return assertPipe(pipe, description)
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
