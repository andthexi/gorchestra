import type {
	Schema,
	ValidationError,
	ValidationResult,
	ExecutionResult,
	ValidationExecution,
} from '@gorchestra/schema'

export type Child = {
	schema: Schema<unknown, unknown, boolean>
	value: unknown
	path(error: ValidationError): (string | number)[]
}

export function collectChildren<Value, ExecutionAsync extends boolean>(
	execution: ValidationExecution<ExecutionAsync>,
	children: readonly Child[],
	value: Value,
): ExecutionResult<ValidationResult<Value>, boolean> {
	const errors = execution.collect<unknown, boolean>(
		children,
		(_value, index) => {
			const child = children[index]
			if (child === undefined) throw new Error('Invalid child index')
			return execution.run(child.schema, child.value)
		},
		(index, error) => {
			const child = children[index]
			if (child === undefined) throw new Error('Invalid child index')
			return child.path(error)
		},
	)
	return execution.map<ValidationError[], ValidationResult<Value>, ExecutionAsync | boolean>(errors, (collected) =>
		collected.length === 0 ? { valid: true as const, value } : { valid: false as const, errors: collected },
	)
}

export function prefixError(index: number | string, error: ValidationError): ValidationError {
	return { ...error, path: [index, ...error.path] }
}
