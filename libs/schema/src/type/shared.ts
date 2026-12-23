import type { Arguments } from '../argument/index.js'
import { isRecord, check, normalizedArguments } from '../argument/shared.js'
import type { ValidatorCompiler } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import { attachSchemaRules } from '../schema/shared.js'
import { schemaState } from '../schema/state.js'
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
	definition: RuleLike,
	domain: ((arguments_: readonly unknown[]) => readonly unknown[]) | undefined,
	receiver: unknown,
	supplied: readonly unknown[],
): Schema<unknown> {
	const arguments_ = normalizedArguments(supplied, descriptors, 'Type')
	const compiled: unknown = Reflect.apply(compile, receiver, arguments_)
	const schema = attachSchemaRules(Schema.from(compiled as Validator<unknown>), rules)
	const state = schemaState.get(schema)
	if (state === undefined) throw new Error('Invalid Schema state')
	schemaState.set(schema, {
		...state,
		comparison: { definition, arguments: arguments_ },
		...(domain === undefined ? {} : { domain: domain(arguments_) }),
	})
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
