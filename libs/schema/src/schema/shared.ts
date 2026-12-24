import { v } from 'valleyed'
import type { Pipe } from 'valleyed'

import type { Arguments } from '../argument/index.js'
import { checkedDescriptor, check, checkMetadata, normalizedArguments } from '../argument/shared.js'
import type { CompiledTypeGuarantee } from '../guarantee/index.js'
import type { Rule } from '../rule/index.js'
import { ruleValidatorCompiler, runtimeRule } from '../rule/shared.js'
import type {
	ArgumentDescription,
	Metadata,
	PortableValue,
	SchemaDescription,
	ValidationResult,
	Validator,
} from '../shared.js'
import type { Schema } from './index.js'
import { encodeUnknownArgument } from './portable.js'
import type { Binding, RuleApplication, RuleLike, SchemaState } from './state.js'
import type { AuthoredSchema } from './types.js'

type SchemaAccess = {
	read(schema: object): SchemaState
	write(schema: object, state: SchemaState): void
}
let schemaAccess: SchemaAccess | undefined

export function registerSchemaAccess(access: {
	read(schema: object): SchemaState
	write(schema: object, state: SchemaState): void
}): void {
	schemaAccess = access
}

function readSchema(schema: object): SchemaState {
	return check<SchemaAccess>(schemaAccess, (input) => input !== undefined, 'Invalid Schema access').read(schema)
}

function writeSchema(schema: object, state: SchemaState): void {
	check<SchemaAccess>(schemaAccess, (input) => input !== undefined, 'Invalid Schema access').write(schema, state)
}

export function schemaStateForComparison(schema: object): SchemaState {
	return readSchema(schema)
}

function defineRuleMethods(schema: Schema<unknown, unknown>, rules: Readonly<Record<string, RuleLike>>): void {
	for (const [name, rule] of Object.entries(rules)) {
		Object.defineProperty(schema, name, {
			value: (...args: unknown[]) => applySchemaRule(schema, name, rule as Rule<never>, args),
			writable: true,
			enumerable: true,
			configurable: true,
		})
	}
}

function encodeArgument(value: unknown, descriptor: ArgumentDescription): PortableValue {
	switch (descriptor.type) {
		case 'optional':
			return value === undefined ? undefined : encodeArgument(value, descriptor.argument)
		case 'schema':
			return (value as Schema<unknown, unknown>).describe()
		case 'unknown':
			return encodeUnknownArgument(value)
		case 'string':
		case 'boolean':
		case 'number':
			return descriptor.type === 'number' && Object.is(value, -0) ? 0 : (value as string | number | boolean)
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
	return Array.from(values, (value, index) => encodeArgument(value, checkedDescriptor(descriptors[index]!)))
}

function copySchema<Value, Rules>(source: Schema<Value, unknown>, state: SchemaState): AuthoredSchema<Value, Rules> {
	const factory = source.constructor as typeof Schema
	const schema = factory.from<Value>(state.type, (value) => state.validator(value) as ValidationResult<Value>)
	writeSchema(schema, state)
	defineRuleMethods(schema, state.rules)
	return schema as AuthoredSchema<Value, Rules>
}

export function describeSchemaState(schema: object): SchemaDescription {
	const state = readSchema(schema)
	const arguments_ =
		state.binding === undefined ? [] : encodeArguments(state.binding.arguments, state.binding.descriptors)
	const rules = state.applications.map((application) => {
		const encoded = encodeArguments(application.arguments, application.descriptors)
		return { type: application.type, ...(encoded.length === 0 ? {} : { arguments: encoded }) }
	})
	return {
		type: state.type,
		...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
		...(rules.length === 0 ? {} : { rules }),
		...state.metadata,
	}
}

export function withSchemaMetadata<Value, Rules>(
	schema: Schema<Value, Rules>,
	metadata: Metadata,
): AuthoredSchema<Value, Rules> {
	const state = readSchema(schema)
	return copySchema<Value, Rules>(schema, {
		...state,
		metadata: {
			...state.metadata,
			...metadata,
		},
	})
}

export function applySchemaRule<Value, Rules>(
	schema: Schema<Value, Rules>,
	name: string,
	rule: Rule<never>,
	supplied: readonly unknown[],
): AuthoredSchema<Value, Rules> {
	const state = readSchema(schema)
	const runtime = runtimeRule(rule)
	const args = normalizedArguments(supplied, runtime.arguments)
	const compile = ruleValidatorCompiler(rule)
	const validator = check<Validator<unknown>>(
		Reflect.apply(compile, undefined, args),
		(input) => typeof input === 'function',
		`Rule ${name} must return a Validator`,
	)
	const factory = schema.constructor as typeof Schema
	const ruleSchema = factory.from(name, validator)
	const application: RuleApplication = {
		type: name,
		arguments: args,
		descriptors: runtime.arguments,
		schema: ruleSchema,
		definition: rule,
	}
	return copySchema<Value, Rules>(schema, { ...state, applications: [...state.applications, application] })
}

export function bindSchema<Value, Rules extends Readonly<Record<string, RuleLike>>>(
	source: Schema<Value, unknown>,
	rules: Rules,
	binding: Binding,
): AuthoredSchema<Value, Rules> {
	return copySchema<Value, Rules>(source, { ...readSchema(source), type: binding.type, rules, binding })
}

export function attachSchemaRules<Value, Rules extends Readonly<Record<string, RuleLike>>>(
	source: Schema<Value, unknown>,
	rules: Rules,
): AuthoredSchema<Value, Rules> {
	return copySchema<Value, Rules>(source, { ...readSchema(source), rules })
}

export function setCompiledArguments(schema: Schema<unknown>, arguments_: readonly unknown[]): void {
	writeSchema(schema, { ...readSchema(schema), compiledArguments: arguments_ })
}

export function takeCompiledArguments(schema: Schema<unknown>): readonly unknown[] {
	const state = readSchema(schema)
	const arguments_ = state.compiledArguments ?? []
	const { compiledArguments: _compiledArguments, ...next } = state
	writeSchema(schema, next)
	return arguments_
}

export function setSchemaGuarantee(
	schema: Schema<unknown>,
	definition: object,
	arguments_: readonly unknown[],
	guarantee: CompiledTypeGuarantee<readonly unknown[]>,
): void {
	const state = readSchema(schema)
	const domain = guarantee.domain === undefined ? undefined : Reflect.apply(guarantee.domain, undefined, [arguments_])
	writeSchema(schema, {
		...state,
		...(domain === undefined ? {} : { domain }),
		comparison: {
			definition,
			arguments: arguments_,
			...(guarantee.domain === undefined ? {} : { domain: guarantee.domain }),
			...(guarantee.compare === undefined ? {} : { compare: guarantee.compare }),
		},
	})
}

export function restoreMetadata(value: unknown): Metadata {
	return checkMetadata(value)
}

export function preflightArgument(value: unknown, descriptor: ArgumentDescription): void {
	check(value, (input) => v.validate(configurationPipe(descriptor), input).valid, 'Invalid configuration argument')
	check(
		value,
		(input) => descriptor.type !== 'number' || (typeof input === 'number' && Number.isFinite(input)),
		'Invalid configuration argument',
	)
}

function configurationPipe(descriptor: ArgumentDescription): Pipe<unknown, unknown> {
	switch (descriptor.type) {
		case 'optional':
			return v.optional(configurationPipe(descriptor.argument))
		case 'schema':
			return v.custom(() => true, 'Expected a Schema')
		case 'unknown':
			return v.any<unknown>()
		case 'string':
			return v.string()
		case 'number':
			return v.number().pipe(v.gt(-Infinity), v.lt(Infinity))
		case 'boolean':
			return v.boolean()
		case 'list':
			return v.array(configurationPipe(descriptor.argument))
		case 'record':
			return v.record(v.string(), configurationPipe(descriptor.argument))
		default:
			throw new Error('Invalid Argument descriptor')
	}
}
