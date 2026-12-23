const schemaInstances = new WeakSet<object>()

export function registerSchema(value: object): void {
	schemaInstances.add(value)
}

export function isSchema(value: unknown): value is object {
	return typeof value === 'object' && value !== null && schemaInstances.has(value)
}
