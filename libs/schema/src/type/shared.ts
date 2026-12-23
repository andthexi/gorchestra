import { argumentCapability } from '../argument/capability.js'
import type { Arguments } from '../argument/index.js'
import { isRecord, check, normalizedArguments } from '../argument/shared.js'
import type { ValidatorCompiler } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import { attachSchemaRules } from '../schema/shared.js'
import type { RuleLike, RuntimeRules } from '../schema/state.js'
import type { Validator } from '../shared.js'

type CompiledArguments = { readonly schema: object; readonly arguments: readonly unknown[] }
const typeRules = new WeakMap<object, RuntimeRules>()
const typeArguments = new WeakMap<object, Arguments>()
const compiledArguments = new WeakMap<object, CompiledArguments>()

export function registerTypeRuntime(type: object, rules: RuntimeRules, descriptors: Arguments): void {
	typeRules.set(type, rules)
	typeArguments.set(type, descriptors)
}

export function runtimeTypeRules(type: object): RuntimeRules {
	return check<RuntimeRules>(typeRules.get(type), (value) => value !== undefined, 'Invalid Type state')
}

export function runtimeTypeArguments(type: object): Arguments {
	return check<Arguments>(typeArguments.get(type), (value) => value !== undefined, 'Invalid Type state')
}

export function compileTypeCallable(
	compile: ValidatorCompiler,
	descriptors: Arguments,
	rules: Readonly<Record<string, RuleLike>>,
	receiver: unknown,
	supplied: readonly unknown[],
	async = false,
): Schema<unknown, Record<never, never>, boolean> {
	const arguments_ = normalizedArguments(supplied, descriptors, 'Type')
	const compiled: unknown = Reflect.apply(compile, receiver, arguments_)
	const childAsync = argumentCapability(arguments_, descriptors)
	const schema = attachSchemaRules(Schema.from(compiled as Validator<unknown, boolean>, async, childAsync), rules)
	compiledArguments.set(schema, { schema, arguments: arguments_ })
	return schema
}

function assertCompiledTypeArguments(schema: object): CompiledArguments {
	const compiled = compiledArguments.get(schema)
	if (compiled === undefined || !isRecord(compiled) || compiled.schema !== schema)
		throw new Error('Invalid compiled Type state')
	return compiled
}

export function takeCompiledArguments(schema: object): readonly unknown[] {
	const compiled = assertCompiledTypeArguments(schema)
	compiledArguments.delete(schema)
	return compiled.arguments
}
