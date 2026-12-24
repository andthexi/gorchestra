import { v } from 'valleyed'
import type { Pipe } from 'valleyed'

import { argumentCapability } from '../argument/capability.js'
import type { Arguments } from '../argument/index.js'
import { checkedDescriptor, check, checkMetadata, normalizedArguments } from '../argument/shared.js'
import type { Rule } from '../rule/index.js'
import { ruleCompiler, runtimeRule } from '../rule/shared.js'
import type { ArgumentDescription, Metadata, PortableValue, SchemaDescription, Validator } from '../shared.js'
import type { Schema } from './index.js'
import type { Binding, RuleApplication, RuleLike, SchemaState } from './state.js'
import type { AppliedAsync, AuthoredSchema } from './types.js'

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

export function readSchemaState(schema: object): SchemaState {
	return check<SchemaAccess>(schemaAccess, (input) => input !== undefined, 'Invalid Schema access').read(schema)
}

function writeSchema(schema: object, state: SchemaState): void {
	check<SchemaAccess>(schemaAccess, (input) => input !== undefined, 'Invalid Schema access').write(schema, state)
}

function defineRuleMethods(schema: Schema<unknown, unknown, boolean>, rules: Readonly<Record<string, RuleLike>>): void {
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
			return (value as Schema<unknown, unknown, boolean>).describe()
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

function copySchema<Value, Rules, Async extends boolean>(
	source: Schema<Value, unknown, boolean>,
	state: SchemaState,
): AuthoredSchema<Value, Rules, Async> {
	const factory = source.constructor as typeof Schema
	const schema = factory.from<Value, boolean, boolean>(
		state.type,
		((value, execution) => state.validator(value, execution)) as Validator<Value, boolean, boolean>,
		state.ownAsync,
		state.childAsync,
	) as Schema<Value, Record<never, never>, Async>
	writeSchema(schema, state)
	defineRuleMethods(schema, state.rules)
	return schema as AuthoredSchema<Value, Rules, Async>
}

export function describeSchemaState(schema: object): SchemaDescription {
	const state = readSchemaState(schema)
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

export function withSchemaMetadata<Value, Rules, Async extends boolean>(
	schema: Schema<Value, Rules, Async>,
	metadata: Metadata,
): AuthoredSchema<Value, Rules, Async> {
	const fields = checkMetadata(metadata)
	const state = readSchemaState(schema)
	return copySchema<Value, Rules, Async>(schema, {
		...state,
		metadata: {
			...state.metadata,
			...(Object.hasOwn(fields, 'label') ? { label: fields.label } : {}),
			...(Object.hasOwn(fields, 'description') ? { description: fields.description } : {}),
		},
	})
}

export function applySchemaRule<Value, Rules, Async extends boolean>(
	schema: Schema<Value, Rules, Async>,
	name: string,
	rule: Rule<never>,
	supplied: readonly unknown[],
): AuthoredSchema<Value, Rules, boolean>
export function applySchemaRule<
	Value,
	Rules,
	Async extends boolean,
	Compile extends (...args: never[]) => Schema<unknown, unknown, boolean>,
>(
	schema: Schema<Value, Rules, Async>,
	name: string,
	rule: Rule<Compile>,
	supplied: readonly unknown[],
): AuthoredSchema<Value, Rules, AppliedAsync<Async, Compile>>
export function applySchemaRule<Value, Rules, Async extends boolean>(
	schema: Schema<Value, Rules, Async>,
	name: string,
	rule: Rule<(...args: never[]) => Schema<unknown, unknown, boolean>>,
	supplied: readonly unknown[],
): AuthoredSchema<Value, Rules, boolean> {
	const state = readSchemaState(schema)
	const runtime = runtimeRule(rule)
	const args = normalizedArguments(supplied, runtime.arguments)
	const compiled = Reflect.apply(ruleCompiler(rule), undefined, args) as Validator<unknown, boolean, boolean>
	check(compiled, (input) => typeof input === 'function', `Rule ${name} must return a Validator`)
	const ruleSchema = schema.constructor as typeof Schema
	const application: RuleApplication = {
		type: name,
		arguments: args,
		descriptors: runtime.arguments,
		schema: ruleSchema.from<unknown, boolean, boolean>(
			name,
			compiled,
			runtime.async,
			argumentCapability(args, runtime.arguments),
		),
	}
	const async = state.async || runtime.async || argumentCapability(args, runtime.arguments)
	return copySchema<Value, Rules, boolean>(schema, {
		...state,
		async,
		applications: [...state.applications, application],
	})
}

export function bindSchema<Value, Rules extends Readonly<Record<string, RuleLike>>, Async extends boolean>(
	source: Schema<Value, unknown, Async>,
	rules: Rules,
	binding: Binding,
): AuthoredSchema<Value, Rules, Async> {
	return copySchema<Value, Rules, Async>(source, {
		...readSchemaState(source),
		type: binding.type,
		rules,
		binding,
	})
}

export function attachSchemaRules<Value, Rules extends Readonly<Record<string, RuleLike>>, Async extends boolean>(
	source: Schema<Value, unknown, Async>,
	rules: Rules,
): AuthoredSchema<Value, Rules, Async> {
	return copySchema<Value, Rules, Async>(source, {
		...readSchemaState(source),
		rules,
	})
}

export function setCompiledArguments(schema: Schema<unknown, unknown, boolean>, arguments_: readonly unknown[]): void {
	writeSchema(schema, { ...readSchemaState(schema), compiledArguments: arguments_ })
}

export function takeCompiledArguments(schema: Schema<unknown, unknown, boolean>): readonly unknown[] {
	const state = readSchemaState(schema)
	const arguments_ = state.compiledArguments ?? []
	const { compiledArguments: _compiledArguments, ...next } = state
	writeSchema(schema, next)
	return arguments_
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
