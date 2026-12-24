import { PipeError, v } from 'valleyed'

import type { ArgumentDescription, Metadata } from '../shared.js'
import type { Argument, Arguments } from './index.js'

export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function check<Value>(value: unknown, predicate: (input: unknown) => boolean, message: string): Value {
	const result = v.compile(v.custom(predicate, message), { allErrors: true })(value)
	if (result instanceof PipeError) throw result as unknown as Error
	return result as Value
}

export function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
	return Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))
}

export function validMetadataFields(value: Record<string, unknown>): boolean {
	return (
		(!Object.hasOwn(value, 'label') || value.label !== undefined) &&
		(!Object.hasOwn(value, 'description') || value.description !== undefined) &&
		v.validate(metadataPipe, value).valid
	)
}

const metadataPipe = v.object({ label: v.optional(v.string()), description: v.optional(v.string()) })

export function checkMetadata(value: unknown): Metadata {
	return check<Metadata>(
		value,
		(input) => isRecord(input) && hasOnlyKeys(input, ['label', 'description']) && validMetadataFields(input),
		'Invalid metadata',
	)
}

export function checkedDescriptor(argument: Argument<unknown, boolean>): ArgumentDescription {
	return argument.describe()
}

function normalizeContainerValues(
	original: unknown,
	entries: readonly (readonly [string | number, unknown])[],
	normalize: (value: unknown) => unknown,
): unknown {
	let changed =
		entries.length !== (Array.isArray(original) ? original.length : Object.keys(original as object).length)
	const normalized = entries.map(([key, value]) => {
		const next = normalize(value)
		if (!Object.is(next, value)) changed = true
		return [key, next] as const
	})
	if (!changed) return original
	return Array.isArray(original)
		? normalized.map(([, value]) => value)
		: Object.fromEntries(normalized as readonly (readonly [string, unknown])[])
}

export function normalizedArguments(supplied: readonly unknown[], descriptors: Arguments): unknown[] {
	const args = [...supplied]
	while (
		args.length > 0 &&
		args[args.length - 1] === undefined &&
		descriptors[args.length - 1]?.describe().type === 'optional'
	)
		args.pop()
	for (let index = 0; index < Math.min(args.length, descriptors.length); index += 1)
		args[index] = normalizeTypedArgument(args[index], descriptors[index]!.describe())
	return args
}

function normalizeTypedArgument(value: unknown, descriptor: ArgumentDescription): unknown {
	switch (descriptor.type) {
		case 'optional':
			return value === undefined ? value : normalizeTypedArgument(value, descriptor.argument)
		case 'number':
			check(value, Number.isFinite, 'Invalid configuration argument')
			return Object.is(value, -0) ? 0 : value
		case 'list':
			return normalizeContainerValues(
				value,
				(value as readonly unknown[]).map((item, index) => [index, item] as const),
				(item) => normalizeTypedArgument(item, descriptor.argument),
			)
		case 'record':
			return normalizeContainerValues(
				value,
				Object.entries(value as Record<string, unknown>).filter(
					([, item]) => !(descriptor.argument.type === 'optional' && item === undefined),
				),
				(item) => normalizeTypedArgument(item, descriptor.argument),
			)
		case 'string':
		case 'boolean':
		case 'schema':
		case 'unknown':
			return value
		default:
			throw new Error('Invalid Argument descriptor')
	}
}
