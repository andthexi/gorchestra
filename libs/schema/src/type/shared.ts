import type { Arguments, InferArguments } from '../argument/index.js'
import { normalizedArguments, check } from '../argument/shared.js'
import type { CompiledTypeGuarantee, TypeComparisonParameters, TypeGuarantee } from '../guarantee/index.js'
import type { Compiler, InferredRuleDefinition, ValidatorCompiler } from '../rule/index.js'
import type { RuleGuarantee } from '../rule/shared.js'
import { Schema } from '../schema/index.js'
import { attachSchemaRules, setCompiledArguments, setSchemaGuarantee } from '../schema/shared.js'
import type { RuntimeRules } from '../schema/state.js'
import type { Validator } from '../shared.js'
import type { Type } from './index.js'

export type TypeComparison<Authoring extends Compiler> = (
	...parameters: TypeComparisonParameters<Parameters<Authoring>>
) => boolean
export type InferredTypeDefinition<Args extends Arguments, C extends ValidatorCompiler> = Omit<
	InferredRuleDefinition<Args, C>,
	'guarantee'
> & {
	readonly guarantee?: TypeGuarantee<InferArguments<NoInfer<Args>>>
}

export type TypeRuntime = {
	readonly rules: RuntimeRules
	readonly arguments: Arguments
	readonly compile: Compiler
	readonly guarantee: CompiledTypeGuarantee<readonly unknown[]>
	readonly ruleGuarantee?: RuleGuarantee
}
type TypeAccess = (type: object) => TypeRuntime
let typeAccess: TypeAccess | undefined

export function registerTypeAccess(
	access: (type: object) => {
		readonly rules: RuntimeRules
		readonly arguments: Arguments
		readonly compile: Compiler
		readonly guarantee: CompiledTypeGuarantee<readonly unknown[]>
		readonly ruleGuarantee?: RuleGuarantee
	},
): void {
	typeAccess = access
}

function runtimeType(type: object): TypeRuntime {
	return check<TypeRuntime>(typeAccess?.(type), (input) => input !== undefined, 'Invalid Type state')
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
): Schema<unknown> {
	const runtime = runtimeType(type)
	const arguments_ = normalizedArguments(supplied, runtime.arguments)
	const compiled: unknown = Reflect.apply(runtime.compile, type, arguments_)
	const validator = check<Validator<unknown>>(
		compiled,
		(input) => typeof input === 'function',
		`Type ${name} must return a Validator`,
	)
	const schema = attachSchemaRules(Schema.from(name, validator), runtime.rules)
	setCompiledArguments(schema, arguments_)
	setSchemaGuarantee(schema, type, arguments_, runtime.guarantee)
	return schema
}
