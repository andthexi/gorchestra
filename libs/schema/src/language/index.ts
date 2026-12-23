import {
	checkedDescriptor,
	normalizeArgument,
	validArgumentDescription,
	validDescriptorList,
} from '../argument/index.js'
import type { Arguments } from '../argument/index.js'
import { check, hasOnlyKeys, isRecord, validMetadataFields } from '../argument/shared.js'
import type { Schema } from '../schema/index.js'
import { applyRule } from '../schema/index.js'
import type { RuntimeRule, RuntimeRules } from '../schema/state.js'
import type { AuthoredSchema, SchemaFactory } from '../schema/types.js'
import type { ArgumentDescription, Metadata, RuleDescription } from '../shared.js'
import { Type } from '../type/index.js'

function validateArgumentValueForRestore(
	value: unknown,
	descriptor: ArgumentDescription,
	visitSchema: (value: unknown) => void,
): void {
	check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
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
			for (const item of Object.values(value as Record<string, unknown>)) {
				if (descriptor.argument.type === 'optional' && item === undefined) continue
				validateArgumentValueForRestore(item, descriptor.argument, visitSchema)
			}
			return
		default:
			normalizeArgument(value, descriptor)
	}
}

function validatePositionalArguments(
	supplied: unknown,
	descriptors: Arguments,
	label: string,
	visit: (value: unknown, descriptor: ArgumentDescription) => void,
): void {
	check(supplied, Array.isArray, `${label} arguments must be a list`)
	const args = supplied as readonly unknown[]
	check(args, (input) => Array.isArray(input) && input.length <= descriptors.length, `Too many ${label} arguments`)
	check(descriptors, validDescriptorList, `Invalid ${label} descriptors`)
	let length = args.length
	while (
		length > 0 &&
		args[length - 1] === undefined &&
		checkedDescriptor(descriptors[length - 1]).type === 'optional'
	)
		length -= 1
	for (let index = 0; index < descriptors.length; index += 1) {
		const descriptor = checkedDescriptor(descriptors[index])
		if (index < length) visit(args[index], descriptor)
		else
			check(
				descriptor,
				(input) => (input as ArgumentDescription).type === 'optional',
				`Missing required ${label} argument`,
			)
	}
}

export type RegisteredType = {
	arguments: Arguments
	rules: unknown
	compile(name: string): SchemaFactory
	describe(): RuleDescription & { rules?: Record<string, RuleDescription> }
}

export class Language<const Types extends Record<string, RegisteredType>> {
	constructor(readonly types: Types) {
		check(
			types,
			(input) => isRecord(input) && Object.values(input).every((type) => type instanceof Type),
			'Invalid Language Type map',
		)
	}

	compile(): { [Key in keyof Types]: ReturnType<Types[Key]['compile']> } {
		return Object.fromEntries(Object.entries(this.types).map(([name, type]) => [name, type.compile(name)])) as {
			[Key in keyof Types]: ReturnType<Types[Key]['compile']>
		}
	}

	describe(): { types: Record<string, RuleDescription & { rules?: Record<string, RuleDescription> }> } {
		return { types: Object.fromEntries(Object.entries(this.types).map(([name, type]) => [name, type.describe()])) }
	}

	#preflightNode(description: unknown): void {
		const node = check<Record<string, unknown>>(
			description,
			(input) =>
				isRecord(input) &&
				hasOnlyKeys(input, ['type', 'arguments', 'rules', 'label', 'description']) &&
				Object.hasOwn(input, 'type') &&
				typeof input.type === 'string' &&
				validMetadataFields(input),
			'Invalid Schema description',
		)
		const name = node.type as string
		check(name, (input) => typeof input === 'string' && Object.hasOwn(this.types, input), 'Unknown Type')
		const definition = check<RegisteredType>(
			this.types[name as keyof Types],
			(input) => input !== undefined,
			'Unknown Type',
		)
		const arguments_ = Object.hasOwn(node, 'arguments') ? node.arguments : []
		validatePositionalArguments(arguments_, definition.arguments, 'Type', (value, descriptor) =>
			validateArgumentValueForRestore(value, descriptor, (nested) => this.#preflightNode(nested)),
		)
		const rules = definition.rules as RuntimeRules
		const applications = Object.hasOwn(node, 'rules') ? node.rules : []
		check(applications, Array.isArray, 'Schema Rules must be a list')
		for (const application of applications as readonly unknown[]) {
			const ruleNode = check<Record<string, unknown>>(
				application,
				(input) =>
					isRecord(input) &&
					hasOnlyKeys(input, ['type', 'arguments']) &&
					Object.hasOwn(input, 'type') &&
					typeof input.type === 'string',
				'Invalid applied Rule description',
			)
			const ruleName = ruleNode.type as string
			check(ruleName, (input) => typeof input === 'string' && Object.hasOwn(rules, input), 'Unknown Rule')
			const rule = check<RuntimeRule>(rules[ruleName], (input) => input !== undefined, 'Unknown Rule')
			const ruleArguments = Object.hasOwn(ruleNode, 'arguments') ? ruleNode.arguments : []
			validatePositionalArguments(ruleArguments, rule.arguments, 'Rule', (value, descriptor) =>
				validateArgumentValueForRestore(value, descriptor, (nested) => this.#preflightNode(nested)),
			)
		}
	}

	restore(description: unknown): Schema<unknown> {
		this.#preflightNode(description)
		const node = description as Record<string, unknown>
		const name = node.type as keyof Types & string
		const definition = check<RegisteredType>(this.types[name], (input) => input !== undefined, 'Unknown Type')
		const supplied = (Object.hasOwn(node, 'arguments') ? node.arguments : []) as readonly unknown[]
		const decoded = supplied.map((value, index) =>
			this.#decodeArgument(value, checkedDescriptor(definition.arguments[index])),
		)
		let schema = Reflect.apply(definition.compile(name), undefined, decoded) as AuthoredSchema<unknown, unknown>
		const rules = definition.rules as RuntimeRules
		const applications = (Object.hasOwn(node, 'rules') ? node.rules : []) as readonly Record<string, unknown>[]
		for (const application of applications) {
			const rule = check<RuntimeRule>(
				rules[application.type as string],
				(input) => input !== undefined,
				'Unknown Rule',
			)
			const suppliedArguments = (
				Object.hasOwn(application, 'arguments') ? application.arguments : []
			) as readonly unknown[]
			const args = suppliedArguments.map((value, index) =>
				this.#decodeArgument(value, checkedDescriptor(rule.arguments[index])),
			)
			schema = applyRule(schema, application.type as string, args)
		}
		const metadata: Metadata = {
			...(Object.hasOwn(node, 'label') ? { label: node.label as string } : {}),
			...(Object.hasOwn(node, 'description') ? { description: node.description as string } : {}),
		}
		return Object.keys(metadata).length === 0 ? schema : schema.metadata(metadata)
	}

	#decodeArgument(value: unknown, descriptor: ArgumentDescription): unknown {
		check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
		switch (descriptor.type) {
			case 'optional':
				return value === undefined ? undefined : this.#decodeArgument(value, descriptor.argument)
			case 'schema':
				return this.restore(value)
			case 'list':
				return (value as readonly unknown[]).map((item) => this.#decodeArgument(item, descriptor.argument))
			case 'record':
				return Object.fromEntries(
					Object.entries(value as Record<string, unknown>)
						.filter(([, item]) => !(descriptor.argument.type === 'optional' && item === undefined))
						.map(([key, item]) => [key, this.#decodeArgument(item, descriptor.argument)]),
				)
			default:
				return normalizeArgument(value, descriptor)
		}
	}
}
