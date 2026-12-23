import { PipeError, v } from 'valleyed'

import type { Metadata } from '../shared.js'

export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function check<Value>(value: unknown, predicate: (input: unknown) => boolean, message: string): Value {
	const result = v.compile(v.custom(predicate, message), { allErrors: true })(value)
	if (result instanceof PipeError) return raisePipeError(result)
	return result as Value
}

function raisePipeError(error: PipeError): never {
	throw error as unknown as Error
}

export function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
	return Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))
}

export function validMetadataFields(value: Record<string, unknown>): boolean {
	return (
		(!Object.hasOwn(value, 'label') || typeof value.label === 'string') &&
		(!Object.hasOwn(value, 'description') || typeof value.description === 'string')
	)
}

export function checkMetadata(value: unknown): Metadata {
	return check<Metadata>(
		value,
		(input) => isRecord(input) && hasOnlyKeys(input, ['label', 'description']) && validMetadataFields(input),
		'Invalid metadata',
	)
}
