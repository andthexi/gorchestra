import { argumentCapability } from '../argument/capability.js'
import type { Arguments } from '../argument/index.js'
import { normalizedArguments, check } from '../argument/shared.js'
import type { Compiler, ValidatorCompiler } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import { attachSchemaRules, setCompiledArguments } from '../schema/shared.js'
import type { RuntimeRules } from '../schema/state.js'
import type { Validator } from '../shared.js'
import type { Type } from './index.js'

type TypeRuntime = {
	readonly rules: RuntimeRules
	readonly arguments: Arguments
	readonly compile: ValidatorCompiler
	readonly ownAsync: boolean
}
type TypeAccess = (type: object) => TypeRuntime
let typeAccess: TypeAccess | undefined

export function registerTypeAccess(
	access: (type: object) => {
		readonly rules: RuntimeRules
		readonly arguments: Arguments
		readonly compile: ValidatorCompiler
		readonly ownAsync: boolean
	},
): void {
	typeAccess = access
}

function runtimeType(type: object): TypeRuntime {
	if (typeAccess === undefined) throw new Error('Invalid Type access')
	return typeAccess(type)
}

export function runtimeTypeRules(type: object): RuntimeRules {
	return runtimeType(type).rules
}

export function runtimeTypeArguments(type: object): Arguments {
	return runtimeType(type).arguments
}

export function compileType(
	type: Type<Compiler, RuntimeRules>,
	name: string,
	supplied: readonly unknown[],
): Schema<unknown, unknown, boolean> {
	const runtime = runtimeType(type)
	const arguments_ = normalizedArguments(supplied, runtime.arguments)
	const compiled: unknown = Reflect.apply(runtime.compile, type, arguments_)
	const validator = check<Validator<unknown, boolean, boolean>>(
		compiled,
		(input) => typeof input === 'function',
		`Type ${name} must return a Validator`,
	)
	const childAsync = argumentCapability(arguments_, runtime.arguments)
	const source = Schema.from<unknown, boolean, boolean>(name, validator, runtime.ownAsync, childAsync)
	const schema = attachSchemaRules(source as Schema<unknown, unknown, boolean>, runtime.rules)
	setCompiledArguments(schema, arguments_)
	return schema
}
