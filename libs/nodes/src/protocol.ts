import { v, type Pipe, type PipeInput, type PipeOutput, type PipeCompiledFn } from 'valleyed'

export type JSONValue = null | boolean | number | string | readonly JSONValue[] | { readonly [key: string]: JSONValue }

export type JSONCompatibleMember<Value> = Value extends unknown
	? [Extract<Value, (...args: never[]) => unknown>] extends [never]
		? [Extract<Value, abstract new (...args: never[]) => unknown>] extends [never]
			? [Value] extends [JSONValue]
				? true
				: Value extends readonly (infer Element)[]
					? [Element] extends [JSONValue]
						? true
						: false
					: Value extends object
						? false extends {
								[Key in keyof Value]-?: Record<never, never> extends Pick<Value, Key>
									? [Exclude<Value[Key], undefined>] extends [JSONValue]
										? true
										: false
									: [Value[Key]] extends [JSONValue]
										? true
										: false
							}[keyof Value]
							? false
							: true
						: false
			: false
		: false
	: never

export type JSONCompatible<Value> = [Exclude<Value, undefined>] extends [never]
	? true
	: false extends JSONCompatibleMember<Exclude<Value, undefined>>
		? false
		: true

export type JSONPipe<PipeType extends Pipe<unknown, unknown>> =
	JSONCompatible<PipeInput<PipeType>> extends true
		? JSONCompatible<PipeOutput<PipeType>> extends true
			? PipeType
			: never
		: never

export type NodeReference = {
	source: string
	package: string
	node: string
	selector?: string
}

export type ChildRequest = { node: NodeReference; input?: JSONValue }

const nonblankStringPipe = v.custom<string>((value) => typeof value === 'string' && value.trim().length > 0)
export function strictObjectPipe<Input extends Record<string, unknown>, Output>(
	keys: readonly string[],
	pipe: Pipe<Input, Output>,
	optionalKeys: readonly string[] = [],
): Pipe<Input, Output> {
	return v.custom<Input>((value) => isExactRecordKeys(value, keys, optionalKeys)).pipe(pipe)
}

export const nodeReferencePipe = strictObjectPipe(
	['source', 'package', 'node', 'selector'],
	v.object({
		source: nonblankStringPipe,
		package: nonblankStringPipe,
		node: nonblankStringPipe,
		selector: v.optional(nonblankStringPipe),
	}),
	['selector'],
)

export const pinnedNodeReferencePipe = strictObjectPipe(
	['source', 'package', 'node', 'version'],
	v.object({
		source: nonblankStringPipe,
		package: nonblankStringPipe,
		node: nonblankStringPipe,
		version: nonblankStringPipe,
	}),
)

const childRequestPipe = strictObjectPipe(
	['node', 'input'],
	v.object({
		node: nodeReferencePipe,
		input: v.optional(v.custom<JSONValue>(() => true)),
	}),
	['input'],
)

const childIdentifierPipe = v.custom<string>((value) => typeof value === 'string' && value.trim().length > 0)

const childRequestsPipe = v.custom<Record<string, ChildRequest>>((children) => {
	if (!isChildRequestRecord(children)) return false
	return Reflect.ownKeys(children).every((key) => {
		if (typeof key !== 'string' || !v.validate(childIdentifierPipe, key).valid) return false
		const descriptor = Object.getOwnPropertyDescriptor(children, key)
		if (!descriptor || !('value' in descriptor)) return false
		return v.validate(childRequestPipe, descriptor.value).valid
	})
})

export function compileChildRequests(): PipeCompiledFn<typeof childRequestsPipe> {
	try {
		return v.compile(childRequestsPipe)
	} catch {
		throw new TypeError('Invalid Node child request Pipe')
	}
}

function isExactRecordKeys(
	value: unknown,
	expected: readonly string[],
	optional: readonly string[] = [],
): value is Record<string, unknown> {
	if (!isPlainDataRecord(value)) return false
	const keys = Reflect.ownKeys(value)
	return (
		keys.every((key) => typeof key === 'string' && expected.includes(key)) &&
		optional.every((key) => !Object.hasOwn(value, key) || value[key] !== undefined)
	)
}

function isChildRequestRecord(value: unknown): value is Record<string, ChildRequest> {
	if (!isPlainDataRecord(value)) return false
	const keys = Reflect.ownKeys(value)
	return keys.length > 0 && keys.every((key) => typeof key === 'string')
}

function isPlainDataRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
	const prototype = Reflect.getPrototypeOf(value)
	if (prototype !== Object.prototype && prototype !== null) return false
	return Reflect.ownKeys(value).every((key) => {
		if (typeof key !== 'string') return false
		const descriptor = Object.getOwnPropertyDescriptor(value, key)
		return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor
	})
}

export type PinnedNodeReference = {
	source: string
	package: string
	node: string
	version: string
}
