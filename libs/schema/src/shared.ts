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
		| { type: 'string' | 'number' | 'boolean' | 'schema' | 'unknown' }
		| { type: 'optional' | 'record' | 'list'; argument: ArgumentDescription }
	)
export type ValidationPath = (string | number)[]
export type ValidationError = { path: ValidationPath; messages: string[] }
export type ValidationResult<Value = unknown> =
	{ valid: true; value: Value } | { valid: false; errors: ValidationError[] }
export type SchemaValidation<Value> = ValidationResult<Value>
export type Validator<Value> = (value: unknown) => ValidationResult<Value>
