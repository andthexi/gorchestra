import type { Arguments } from '../argument/index.js'
import {
	checkedDescriptor,
	validArgumentDescription,
	check,
	checkMetadata,
	normalizedArguments,
} from '../argument/shared.js'
import { runtimeRule } from '../rule/shared.js'
import type { ArgumentDescription, Metadata, PortableValue, SchemaDescription, ValidationResult } from '../shared.js'
import { isSchema } from './identity.js'
import type { Schema } from './index.js'
import { encodeUnknownArgument } from './portable.js'
import { schemaState } from './state.js'
import type { Binding, RuleLike, SchemaState } from './state.js'
import type { AuthoredSchema } from './types.js'

function stateFor(schema: object): SchemaState {
	return check<SchemaState>(schemaState.get(schema), (input) => input !== undefined, 'Invalid Schema state')
}

function defineRuleMethods(schema: Schema<unknown, unknown>, rules: Readonly<Record<string, RuleLike>>): void {
	for (const name of Object.keys(rules)) {
		Object.defineProperty(schema, name, {
			value: (...args: unknown[]) => applySchemaRule(schema, name, args),
			writable: true,
			enumerable: true,
			configurable: true,
		})
	}
}

function encodeArgument(value: unknown, descriptor: ArgumentDescription): PortableValue {
	check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
	switch (descriptor.type) {
		case 'optional':
			check(value, (input) => input !== undefined, 'Undefined cannot be serialized inside an argument')
			return encodeArgument(value, descriptor.argument)
		case 'schema':
			return (value as Schema<unknown, unknown>).describe()
		case 'unknown':
			return encodeUnknownArgument(value)
		case 'string':
		case 'boolean':
			return value as string | boolean
		case 'number':
			return Object.is(value, -0) ? 0 : (value as number)
		case 'list':
			return Array.from(value as readonly unknown[], (item) => encodeArgument(item, descriptor.argument))
		case 'record':
			return Object.fromEntries(
				Object.entries(value as Record<string, unknown>)
					.filter(([, item]) => !(descriptor.argument.type === 'optional' && item === undefined))
					.map(([key, item]) => [key, encodeArgument(item, descriptor.argument)]),
			)
		default:
			throw new Error('Invalid Argument descriptor')
	}
}

function encodeArguments(values: readonly unknown[], descriptors: Arguments): PortableValue[] {
	return Array.from(values, (value, index) => encodeArgument(value, checkedDescriptor(descriptors[index])))
}

function copySchema<Value, Rules>(source: Schema<Value, unknown>, state: SchemaState): AuthoredSchema<Value, Rules> {
	check(source, (input): input is object => isSchema(input) && schemaState.has(input), 'Invalid Schema state')
	const factory = source.constructor as typeof Schema
	const schema = factory.from<Value>((value) => state.validator(value) as ValidationResult<Value>)
	schemaState.set(schema, state)
	defineRuleMethods(schema, state.rules)
	return schema as AuthoredSchema<Value, Rules>
}

export function describeSchemaState(schema: object): SchemaDescription {
	const state = stateFor(schema)
	const binding = check<Binding>(
		state.binding,
		(input) => input !== undefined,
		'Schema has no registered Type identity',
	)
	const arguments_ = encodeArguments(binding.arguments, binding.descriptors)
	const rules = state.applications.map((application) => {
		const rule = check<RuleLike>(
			state.rules[application.type],
			(input) => input !== undefined,
			`Unknown Rule: ${application.type}`,
		)
		const encoded = encodeArguments(application.arguments, runtimeRule(rule).arguments)
		return { type: application.type, ...(encoded.length === 0 ? {} : { arguments: encoded }) }
	})
	return {
		type: binding.type,
		...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
		...(rules.length === 0 ? {} : { rules }),
		...state.metadata,
	}
}

export function withSchemaMetadata<Value, Rules>(
	schema: Schema<Value, Rules>,
	metadata: Metadata,
): AuthoredSchema<Value, Rules> {
	const fields = checkMetadata(metadata)
	const state = stateFor(schema)
	return copySchema<Value, Rules>(schema, {
		...state,
		metadata: {
			...state.metadata,
			...(Object.hasOwn(fields, 'label') ? { label: fields.label } : {}),
			...(Object.hasOwn(fields, 'description') ? { description: fields.description } : {}),
		},
	})
}

export function applySchemaRule<Value, Rules>(
	schema: Schema<Value, Rules>,
	name: string,
	supplied: readonly unknown[],
): AuthoredSchema<Value, Rules> {
	const state = stateFor(schema)
	const rule = check<RuleLike>(state.rules[name], (input) => input !== undefined, `Unknown Rule: ${name}`)
	const args = normalizedArguments(supplied, runtimeRule(rule).arguments, 'Rule')
	const compiled: unknown = Reflect.apply(rule.compile, undefined, args)
	check(compiled, isSchema, 'Rule compile must return a Schema')
	return copySchema<Value, Rules>(schema, {
		...state,
		applications: [
			...state.applications,
			{ type: name, arguments: args, schema: compiled as Schema<unknown>, definition: rule },
		],
	})
}

export function bindSchema<Value, Rules extends Readonly<Record<string, RuleLike>>>(
	source: Schema<Value, unknown>,
	rules: Rules,
	binding: Binding,
): AuthoredSchema<Value, Rules> {
	return copySchema<Value, Rules>(source, { ...stateFor(source), rules, binding })
}

export function attachSchemaRules<Value, Rules extends Readonly<Record<string, RuleLike>>>(
	source: Schema<Value, unknown>,
	rules: Rules,
): AuthoredSchema<Value, Rules> {
	return copySchema<Value, Rules>(source, { ...stateFor(source), rules })
}
