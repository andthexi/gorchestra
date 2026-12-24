import type { Schema } from './schema/index.js'

export type Metadata = { label?: string; description?: string }
export type AppliedRuleDescription = { type: string; arguments?: PortableValue[] }
export type PortableValue =
	| null
	| undefined
	| boolean
	| number
	| string
	| (Metadata & { type: string; arguments?: PortableValue[]; rules?: AppliedRuleDescription[] })
	| PortableValue[]
	| { [key: string]: PortableValue }
export type SchemaDescription = Metadata & {
	type: string
	arguments?: PortableValue[]
	rules?: AppliedRuleDescription[]
}
export type RuleDescription = Metadata & { arguments?: ArgumentDescription[] }
export type ArgumentDescription = Metadata &
	(
		| { type: 'string' | 'number' | 'boolean' | 'schema' }
		| { type: 'optional' | 'record' | 'list'; argument: ArgumentDescription }
	)
export type ValidationPath = (string | number)[]
export type ValidationError = { path: ValidationPath; messages: string[] }
export type ValidationResult<Value = unknown> =
	{ valid: true; value: Value } | { valid: false; errors: ValidationError[] }
export type SchemaValidation<Value> = ValidationResult<Value>
export type ExecutionResult<Value, Async extends boolean> = Async extends true ? Value | PromiseLike<Value> : Value
export type Validator<Value, OwnAsync extends boolean = false, ResultAsync extends boolean = OwnAsync> = {
	bivarianceHack(
		value: unknown,
		execution: ValidationExecution<ResultAsync>,
	): ExecutionResult<ValidationResult<Value>, ResultAsync>
}['bivarianceHack']
export type ValidationExecution<Async extends boolean> = {
	readonly async: Async
	run<Value, Rules, ChildAsync extends boolean>(
		schema: Schema<Value, Rules, ChildAsync>,
		value: unknown,
	): ExecutionResult<ValidationResult<Value>, Async | ChildAsync>
	collect<Value, ChildAsync extends boolean>(
		values: readonly unknown[],
		validate: (value: unknown, index: number) => ExecutionResult<ValidationResult<Value>, ChildAsync>,
		path: (index: number, error: ValidationError) => ValidationPath,
	): ExecutionResult<{ errors: ValidationError[]; values: Value[] }, Async | ChildAsync>
	map<Value, Next, Mode extends boolean>(
		result: ExecutionResult<Value, Mode>,
		map: (value: Value) => Next,
	): ExecutionResult<Next, Mode>
}
