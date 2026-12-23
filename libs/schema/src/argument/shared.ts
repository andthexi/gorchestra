import { PipeError, v } from 'valleyed'
import type { Pipe } from 'valleyed'

import { isSchema } from '../schema/identity.js'
import type { ArgumentDescription, Metadata } from '../shared.js'
import type { Arguments } from './index.js'
const argumentInstances = new WeakSet<object>()

export function registerArgument(argument: object): void {
	argumentInstances.add(argument)
}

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
const descriptorPipe: Pipe<unknown, unknown> = v.lazy(() =>
	v.or([
		v.object({
			type: v.in(['string', 'number', 'boolean', 'schema', 'unknown']),
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}),
		v.object({
			type: v.in(['optional', 'record']),
			argument: descriptorPipe,
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}),
		v.object({
			type: v.eq('list'),
			argument: descriptorPipe,
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}),
	]),
)

export function checkMetadata(value: unknown): Metadata {
	return check<Metadata>(
		value,
		(input) => isRecord(input) && hasOnlyKeys(input, ['label', 'description']) && validMetadataFields(input),
		'Invalid metadata',
	)
}

export function assertArgumentDescription(value: unknown): asserts value is ArgumentDescription {
	check(value, validArgumentDescription, 'Invalid Argument descriptor')
}

function isArgument(value: unknown): boolean {
	return typeof value === 'object' && value !== null && argumentInstances.has(value)
}

export function checkedDescriptor(argument: unknown): ArgumentDescription {
	check(argument, isArgument, 'Invalid Argument descriptor')
	check(argument, validArgumentDescription, 'Invalid Argument descriptor')
	return (argument as { describe(): ArgumentDescription }).describe()
}

export function validArgumentDescription(value: unknown): boolean {
	const actual = isArgument(value) ? (value as { describe(): unknown }).describe() : value
	if (
		!isRecord(actual) ||
		!hasOnlyKeys(actual, ['type', 'argument', 'label', 'description']) ||
		!validMetadataFields(actual)
	)
		return false
	if (!v.validate(descriptorPipe, actual).valid) return false
	switch (actual.type) {
		case 'string':
		case 'number':
		case 'boolean':
		case 'schema':
			return !Object.hasOwn(actual, 'argument')
		case 'unknown':
			return !Object.hasOwn(actual, 'argument')
		case 'optional':
		case 'record':
			return validArgumentDescription(actual.argument)
		case 'list':
			return (
				validArgumentDescription(actual.argument) &&
				(actual.argument as ArgumentDescription).type !== 'optional'
			)
		default:
			throw new Error('Invalid Argument descriptor')
	}
}

export function validDescriptorList(value: unknown): value is Arguments {
	return Array.isArray(value) && value.every((argument) => isArgument(argument) && validArgumentDescription(argument))
}

function validateConfiguration(value: unknown, descriptor: ArgumentDescription): boolean {
	if (!validArgumentDescription(descriptor)) return false
	return v.validate(configurationPipe(descriptor), value).valid
}

function configurationPipe(descriptor: ArgumentDescription): Pipe<unknown, unknown> {
	switch (descriptor.type) {
		case 'optional':
			return v.optional(configurationPipe(descriptor.argument))
		case 'schema':
			return v.custom(isSchema, 'Expected a Schema')
		case 'unknown':
			return v.any<unknown>()
		case 'string':
			return v.string()
		case 'number':
			return v.number().pipe(v.gt(-Infinity), v.lt(Infinity))
		case 'boolean':
			return v.boolean()
		case 'list':
			return v.array(configurationPipe(descriptor.argument))
		case 'record':
			return v.record(v.string(), configurationPipe(descriptor.argument))
		default:
			throw new Error('Invalid Argument descriptor')
	}
}

function normalizeArgumentValue(value: unknown, descriptor: ArgumentDescription): unknown {
	switch (descriptor.type) {
		case 'optional':
			return value === undefined ? value : normalizeArgumentValue(value, descriptor.argument)
		case 'number':
			return Object.is(value, -0) ? 0 : value
		case 'list':
			return normalizeContainerValues(
				value,
				(value as readonly unknown[]).map((item, index) => [index, item] as const),
				(item) => normalizeArgumentValue(item, descriptor.argument),
			)
		case 'record':
			return normalizeContainerValues(
				value,
				Object.entries(value as Record<string, unknown>).filter(
					([, item]) => !(descriptor.argument.type === 'optional' && item === undefined),
				),
				(item) => normalizeArgumentValue(item, descriptor.argument),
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

export function normalizeArgument(value: unknown, descriptor: ArgumentDescription): unknown {
	check(descriptor, validArgumentDescription, 'Invalid Argument descriptor')
	check(value, (input) => validateConfiguration(input, descriptor), 'Invalid configuration argument')
	return normalizeArgumentValue(value, descriptor)
}

export function normalizedArguments(supplied: readonly unknown[], descriptors: Arguments, label: string): unknown[] {
	const inputArguments = check<readonly unknown[]>(supplied, Array.isArray, `${label} arguments must be a list`)
	check(descriptors, validDescriptorList, `Invalid ${label} descriptors`)
	check(
		inputArguments,
		(input) => (input as readonly unknown[]).length <= descriptors.length,
		`Too many ${label} arguments`,
	)
	const args = [...inputArguments]
	while (
		args.length > 0 &&
		args[args.length - 1] === undefined &&
		checkedDescriptor(descriptors[args.length - 1]).type === 'optional'
	)
		args.pop()
	for (let index = 0; index < descriptors.length; index += 1) {
		const descriptor = checkedDescriptor(descriptors[index])
		if (index >= args.length) {
			check(
				descriptor,
				(input) => (input as ArgumentDescription).type === 'optional',
				`Missing required ${label} argument`,
			)
		} else {
			args[index] = normalizeArgument(args[index], descriptor)
		}
	}
	return args
}
