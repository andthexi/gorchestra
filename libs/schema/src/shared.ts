export type Metadata = { label?: string; description?: string }
export type AppliedRuleDescription = { type: string; arguments?: PortableValue[] }
export type PortableValue =
	| null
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
export type ValidationResult = true | string
export type ValidationPath = (string | number)[]
export type ValidationError = { path: ValidationPath; messages: string[] }
export type SchemaValidation<Value> = { valid: true; value: Value } | { valid: false; errors: ValidationError[] }
