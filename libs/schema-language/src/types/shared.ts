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
	createValue: (values: unknown[]) => Value,
): ExecutionResult<ValidationResult<Value>, ExecutionAsync | boolean> {
	const collected = execution.collect<unknown, boolean>(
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
	return execution.map<
		{ errors: ValidationError[]; values: unknown[] },
		ValidationResult<Value>,
		ExecutionAsync | boolean
	>(collected, ({ errors, values }) =>
		errors.length === 0 ? { valid: true as const, value: createValue(values) } : { valid: false as const, errors },
	)
}

export function prefixError(index: number | string, error: ValidationError): ValidationError {
	return { ...error, path: [index, ...error.path] }
}
