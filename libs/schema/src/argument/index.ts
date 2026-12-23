import { isSchema } from '../schema/identity.js'
import type { Schema } from '../schema/index.js'
import type { ArgumentDescription, Metadata } from '../shared.js'
import { check, checkMetadata, hasOnlyKeys, isRecord, validMetadataFields } from './shared.js'

export class Argument<Value> {
	declare readonly valueType: Value
	private constructor(readonly description: ArgumentDescription) {}

	static string(metadata: Metadata = {}): Argument<string> {
		return new Argument({ type: 'string', ...checkMetadata(metadata) })
	}

	static number(metadata: Metadata = {}): Argument<number> {
		return new Argument({ type: 'number', ...checkMetadata(metadata) })
	}

	static boolean(metadata: Metadata = {}): Argument<boolean> {
		return new Argument({ type: 'boolean', ...checkMetadata(metadata) })
	}

	static schema<Value = unknown>(metadata: Metadata = {}): Argument<Schema<Value, unknown>> {
		return new Argument({ type: 'schema', ...checkMetadata(metadata) })
	}

	static optional<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Value | undefined> {
		return new Argument({ type: 'optional', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static record<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument({ type: 'record', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static list<Value>(
		argument: Argument<Value> & (undefined extends Value ? never : unknown),
		metadata: Metadata = {},
	): Argument<readonly Value[]> {
		const descriptor = checkedDescriptor(argument)
		check(
			descriptor,
			(input) => (input as ArgumentDescription).type !== 'optional',
			'List elements cannot be optional',
		)
		return new Argument({ type: 'list', argument: descriptor, ...checkMetadata(metadata) })
	}

	describe(): ArgumentDescription {
		return this.description
	}
}

export type Arguments = readonly Argument<unknown>[]
export type InferArgumentsFromTuple<Args extends Arguments> = Args extends readonly []
	? []
	: Args extends readonly [infer Head extends Argument<unknown>, ...infer Tail extends Arguments]
		? Head extends Argument<infer Value>
			? undefined extends Value
				? [Value?, ...InferArgumentsFromTuple<Tail>]
				: [Value, ...InferArgumentsFromTuple<Tail>]
			: never
		: Args[number] extends Argument<infer Value>
			? Value[]
			: never
export type InferArguments<Args extends Arguments> =
	InferArgumentsFromTuple<Args> extends infer Values extends readonly unknown[] ? [...Values] : never

export function validArgumentDescription(value: unknown): boolean {
	const actual = value instanceof Argument ? value.description : value
	if (
		!isRecord(actual) ||
		!hasOnlyKeys(actual, ['type', 'argument', 'label', 'description']) ||
		!validMetadataFields(actual)
	)
		return false
	if (typeof actual.type !== 'string') return false
	switch (actual.type) {
		case 'string':
		case 'number':
		case 'boolean':
		case 'schema':
			return !Object.hasOwn(actual, 'argument')
		case 'optional':
		case 'record':
			return Object.hasOwn(actual, 'argument') && validArgumentDescription(actual.argument)
		case 'list':
			return (
				Object.hasOwn(actual, 'argument') &&
				validArgumentDescription(actual.argument) &&
				(actual.argument as ArgumentDescription).type !== 'optional'
			)
		default:
			return false
	}
}

export function checkedDescriptor(argument: unknown): ArgumentDescription {
	check(argument, (input) => input instanceof Argument, 'Invalid Argument descriptor')
	check(argument, validArgumentDescription, 'Invalid Argument descriptor')
	return (argument as Argument<unknown>).description
}

export function validDescriptorList(value: unknown): value is readonly Argument<unknown>[] {
	return (
		Array.isArray(value) &&
		value.every((argument) => argument instanceof Argument && validArgumentDescription(argument))
	)
}

function validateConfiguration(value: unknown, descriptor: ArgumentDescription): boolean {
	if (!validArgumentDescription(descriptor)) return false
	switch (descriptor.type) {
		case 'optional':
			return value === undefined || validateConfiguration(value, descriptor.argument)
		case 'schema':
			return isSchema(value)
		case 'string':
			return typeof value === 'string'
		case 'number':
			return typeof value === 'number' && Number.isFinite(value)
		case 'boolean':
			return typeof value === 'boolean'
		case 'list':
			return Array.isArray(value) && value.every((item) => validateConfiguration(item, descriptor.argument))
		case 'record':
			return (
				isRecord(value) &&
				Object.entries(value).every(
					([, item]) =>
						(descriptor.argument.type === 'optional' && item === undefined) ||
						validateConfiguration(item, descriptor.argument),
				)
			)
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
			return value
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
	check(supplied, Array.isArray, `${label} arguments must be a list`)
	check(descriptors, validDescriptorList, `Invalid ${label} descriptors`)
	check(
		supplied,
		(input) => (input as readonly unknown[]).length <= descriptors.length,
		`Too many ${label} arguments`,
	)
	const args = [...supplied]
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
