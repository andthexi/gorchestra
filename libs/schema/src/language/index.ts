import { v } from 'valleyed'
import type { Pipe } from 'valleyed'

import type { Arguments } from '../argument/index.js'
import {
	checkedDescriptor,
	normalizedArguments,
	normalizeArgument,
	validDescriptorList,
	assertArgumentDescription,
	check,
	hasOnlyKeys,
	isRecord,
	validMetadataFields,
} from '../argument/shared.js'
import { Codec } from '../codec/index.js'
import type { LanguageEncoding } from '../codec/index.js'
import type { Compiler } from '../rule/index.js'
import { runtimeRule } from '../rule/shared.js'
import type { Schema } from '../schema/index.js'
import { applySchemaRule, bindSchema } from '../schema/shared.js'
import type { RuleLike } from '../schema/state.js'
import type { AuthoredSchema } from '../schema/types.js'
import type { ArgumentDescription, Metadata, RuleDescription } from '../shared.js'
import { Type } from '../type/index.js'
import { runtimeTypeArguments, runtimeTypeRules, takeCompiledArguments } from '../type/shared.js'

const languageEncodingPipe = v.object({ codec: v.string(), value: v.string() })
const ruleDescriptionPipe = v.object({ type: v.string(), arguments: v.optional(v.array(v.any<unknown>())) })
const portableValuePipe: Pipe<unknown, unknown> = v.lazy(() =>
	v.or([
		v.undefined(),
		v.null(),
		v.boolean(),
		v.number(),
		v.string(),
		v.array(portableValuePipe),
		v.record(v.string(), portableValuePipe),
		v.object({
			type: v.string(),
			arguments: v.optional(v.array(portableValuePipe)),
			rules: v.optional(v.array(ruleDescriptionPipe)),
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}),
	]),
)
const schemaDescriptionPipe = v.fromJson(
	v.object({
		type: v.string(),
		arguments: v.optional(v.array(portableValuePipe)),
		rules: v.optional(v.array(ruleDescriptionPipe)),
		label: v.optional(v.string()),
		description: v.optional(v.string()),
	}),
)

function validateArgumentValueForRestore(
	value: unknown,
	descriptor: ArgumentDescription,
	visitSchema: (value: unknown) => void,
): void {
	assertArgumentDescription(descriptor)
	switch (descriptor.type) {
		case 'optional':
			if (value !== undefined) validateArgumentValueForRestore(value, descriptor.argument, visitSchema)
			return
		case 'schema':
			visitSchema(value)
			return
		case 'list':
			check(value, Array.isArray, 'Argument must be a list')
			for (const item of value as readonly unknown[])
				validateArgumentValueForRestore(item, descriptor.argument, visitSchema)
			return
		case 'record':
			check(value, isRecord, 'Argument must be a record')
			for (const item of Object.values(value as Record<string, unknown>))
				validateArgumentValueForRestore(item, descriptor.argument, visitSchema)
			return
		case 'string':
		case 'number':
		case 'boolean':
			normalizeArgument(value, descriptor)
			return
		default:
			throw new Error('Invalid Argument descriptor')
	}
}

function validatePositionalArguments(
	supplied: unknown,
	descriptors: Arguments,
	label: string,
	visit: (value: unknown, descriptor: ArgumentDescription) => void,
): void {
	const args = check<readonly unknown[]>(supplied, Array.isArray, `${label} arguments must be a list`)
	check(descriptors, validDescriptorList, `Invalid ${label} descriptors`)
	check(args, (input) => Array.isArray(input) && input.length <= descriptors.length, `Too many ${label} arguments`)
	for (let index = 0; index < descriptors.length; index += 1) {
		const descriptor = checkedDescriptor(descriptors[index])
		if (index < args.length) visit(args[index], descriptor)
		else
			check(
				descriptor,
				(input) => (input as ArgumentDescription).type === 'optional',
				`Missing required ${label} argument`,
			)
	}
}

export type RegisteredType = {
	compile: Compiler
	describe(): RuleDescription & { rules?: Record<string, RuleDescription> }
}

export class Language<const Types extends Record<string, RegisteredType>, const Codecs extends Record<string, Codec>> {
	readonly #types: Types
	readonly #codecs: Codecs
	protected constructor(types: Types, codecs: Codecs) {
		check(
			types,
			(input) => isRecord(input) && Object.values(input).every((type) => type instanceof Type),
			'Invalid Language Type map',
		)
		check(
			codecs,
			(input) => isRecord(input) && Object.values(input).every((codec) => codec instanceof Codec),
			'Invalid Language Codec map',
		)
		this.#types = types
		this.#codecs = codecs
	}

	static from<
		const Types extends Record<string, RegisteredType>,
		const Codecs extends Record<string, Codec>,
	>(definition: { types: Types; codecs: Codecs }): Language<Types, Codecs> {
		return new Language(definition.types, definition.codecs)
	}

	encode(value: unknown, codec: keyof Codecs & string): LanguageEncoding<keyof Codecs & string> {
		check(codec, (key) => typeof key === 'string' && Object.hasOwn(this.#codecs, key), 'Unknown Codec')
		const registered = check<Codec>(this.#codecs[codec], (input) => input instanceof Codec, 'Unknown Codec')
		return { codec, value: registered.encode(value) }
	}

	decode(encoding: unknown): unknown {
		check(
			encoding,
			(input) =>
				isRecord(input) &&
				Object.hasOwn(input, 'codec') &&
				Object.hasOwn(input, 'value') &&
				hasOnlyKeys(input, ['codec', 'value']) &&
				v.validate(languageEncodingPipe, input).valid,
			'Invalid Language encoding',
		)
		const envelope = encoding as LanguageEncoding
		check(envelope.codec, (key) => typeof key === 'string' && Object.hasOwn(this.#codecs, key), 'Unknown Codec')
		const registered = check<Codec>(
			this.#codecs[envelope.codec],
			(input) => input instanceof Codec,
			'Unknown Codec',
		)
		return registered.decode(envelope.value)
	}

	compile(): { [Key in keyof Types]: Types[Key]['compile'] } {
		return Object.fromEntries(
			Object.entries(this.#types).map(([name, type]) => [
				name,
				(...supplied: unknown[]) => {
					const source = Reflect.apply(type.compile, type, supplied) as Schema<unknown>
					const arguments_ = takeCompiledArguments(source)
					return bindSchema(source, runtimeTypeRules(type), {
						type: name,
						arguments: arguments_,
						descriptors: runtimeTypeArguments(type),
					})
				},
			]),
		) as unknown as { [Key in keyof Types]: Types[Key]['compile'] }
	}

	describe(): { types: Record<string, RuleDescription & { rules?: Record<string, RuleDescription> }> } {
		return { types: Object.fromEntries(Object.entries(this.#types).map(([name, type]) => [name, type.describe()])) }
	}

	#preflightNode(description: unknown): void {
		check(description, (input) => v.validate(schemaDescriptionPipe, input).valid, 'Invalid Schema description')
		const node = check<Record<string, unknown>>(
			description,
			(input) =>
				isRecord(input) &&
				hasOnlyKeys(input, ['type', 'arguments', 'rules', 'label', 'description']) &&
				Object.hasOwn(input, 'type') &&
				validMetadataFields(input),
			'Invalid Schema description',
		)
		const name = node.type as string
		check(name, (input) => typeof input === 'string' && Object.hasOwn(this.#types, input), 'Unknown Type')
		const definition = check<RegisteredType>(
			this.#types[name as keyof Types],
			(input) => input !== undefined,
			'Unknown Type',
		)
		const arguments_ = Object.hasOwn(node, 'arguments') ? node.arguments : []
		validatePositionalArguments(arguments_, runtimeTypeArguments(definition), 'Type', (value, descriptor) =>
			validateArgumentValueForRestore(value, descriptor, (nested) => this.#preflightNode(nested)),
		)
		const rules = runtimeTypeRules(definition)
		const applications = Object.hasOwn(node, 'rules') ? node.rules : []
		check(applications, Array.isArray, 'Schema Rules must be a list')
		for (const application of applications as readonly unknown[]) {
			const ruleNode = check<Record<string, unknown>>(
				application,
				(input) =>
					isRecord(input) &&
					hasOnlyKeys(input, ['type', 'arguments']) &&
					Object.hasOwn(input, 'type') &&
					v.validate(ruleDescriptionPipe, input).valid,
				'Invalid applied Rule description',
			)
			const ruleName = ruleNode.type as string
			check(ruleName, (input) => typeof input === 'string' && Object.hasOwn(rules, input), 'Unknown Rule')
			const rule = check<RuleLike>(rules[ruleName], (input) => input !== undefined, 'Unknown Rule')
			const ruleArguments = Object.hasOwn(ruleNode, 'arguments') ? ruleNode.arguments : []
			validatePositionalArguments(ruleArguments, runtimeRule(rule).arguments, 'Rule', (value, descriptor) =>
				validateArgumentValueForRestore(value, descriptor, (nested) => this.#preflightNode(nested)),
			)
		}
	}

	restore(description: unknown): Schema<unknown> {
		this.#preflightNode(description)
		return this.#restoreNode(description)
	}

	#restoreNode(description: unknown): Schema<unknown> {
		const node = description as Record<string, unknown>
		const name = node.type as keyof Types & string
		const definition = check<RegisteredType>(this.#types[name], (input) => input !== undefined, 'Unknown Type')
		const supplied = (Object.hasOwn(node, 'arguments') ? node.arguments : []) as readonly unknown[]
		const decoded = supplied.map((value, index) =>
			this.#decodeArgument(value, checkedDescriptor(runtimeTypeArguments(definition)[index])),
		)
		const source = Reflect.apply(definition.compile, definition, decoded) as Schema<unknown>
		const arguments_ = takeCompiledArguments(source)
		let schema = bindSchema(source, runtimeTypeRules(definition), {
			type: name,
			arguments: arguments_,
			descriptors: runtimeTypeArguments(definition),
		}) as AuthoredSchema<unknown, unknown>
		const rules = runtimeTypeRules(definition)
		const applications = (Object.hasOwn(node, 'rules') ? node.rules : []) as readonly Record<string, unknown>[]
		for (const application of applications) {
			const rule = check<RuleLike>(
				rules[application.type as string],
				(input) => input !== undefined,
				'Unknown Rule',
			)
			const suppliedArguments = (
				Object.hasOwn(application, 'arguments') ? application.arguments : []
			) as readonly unknown[]
			const decodedArguments = suppliedArguments.map((value, index) =>
				this.#decodeArgument(value, checkedDescriptor(runtimeRule(rule).arguments[index])),
			)
			const args = normalizedArguments(decodedArguments, runtimeRule(rule).arguments, 'Rule')
			schema = applySchemaRule(schema, application.type as string, args)
		}
		const metadata: Metadata = {
			...(Object.hasOwn(node, 'label') ? { label: node.label as string } : {}),
			...(Object.hasOwn(node, 'description') ? { description: node.description as string } : {}),
		}
		return Object.keys(metadata).length === 0 ? schema : schema.metadata(metadata)
	}

	#decodeArgument(value: unknown, descriptor: ArgumentDescription): unknown {
		assertArgumentDescription(descriptor)
		switch (descriptor.type) {
			case 'optional':
				return value === undefined ? undefined : this.#decodeArgument(value, descriptor.argument)
			case 'schema':
				return this.#restoreNode(value)
			case 'list':
				return (value as readonly unknown[]).map((item) => this.#decodeArgument(item, descriptor.argument))
			case 'record':
				return Object.fromEntries(
					Object.entries(value as Record<string, unknown>).map(([key, item]) => [
						key,
						this.#decodeArgument(item, descriptor.argument),
					]),
				)
			case 'string':
			case 'number':
			case 'boolean':
				return value
			default:
				throw new Error('Invalid Argument descriptor')
		}
	}
}
