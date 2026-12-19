import { v, type Pipe, type PipeInput, type PipeOutput } from 'valleyed'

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
	selector?: string | undefined
}

export type ChildRequest = { node: NodeReference; input?: JSONValue | undefined }

export const nonblankStringPipe = v
	.string()
	.pipe(v.custom((value) => typeof value === 'string' && value.trim().length > 0, 'Must not be blank'))

export function strictObjectPipe<Branches extends Parameters<typeof v.object>[0]>(
	branches: Branches,
): ReturnType<typeof v.object<Branches>> {
	const objectPipe = v.object(branches)
	const expectedKeys = Object.keys(branches)
	return v
		.custom<PipeInput<typeof objectPipe>>((value) => {
			if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
			const prototype = Reflect.getPrototypeOf(value)
			if (prototype !== Object.prototype && prototype !== null) return false
			const keys = Reflect.ownKeys(value)
			if (keys.some((key) => typeof key !== 'string' || !expectedKeys.includes(key))) return false
			return keys.every((key) => {
				if (typeof key !== 'string') return false
				const descriptor = Object.getOwnPropertyDescriptor(value, key)
				return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor
			})
		})
		.pipe(objectPipe)
}

export const nodeReferencePipe = strictObjectPipe({
	source: nonblankStringPipe,
	package: nonblankStringPipe,
	node: nonblankStringPipe,
	selector: v.optional(nonblankStringPipe),
})

export const pinnedNodeReferencePipe = strictObjectPipe({
	source: nonblankStringPipe,
	package: nonblankStringPipe,
	node: nonblankStringPipe,
	version: nonblankStringPipe,
})

const childRequestPipe = strictObjectPipe({
	node: nodeReferencePipe,
	input: v.optional(v.any<JSONValue>()),
})

export const childRequestsPipe = v
	.custom((value: Record<string, PipeInput<typeof childRequestPipe>>) => {
		if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
		const prototype = Reflect.getPrototypeOf(value)
		if (prototype !== Object.prototype && prototype !== null) return false
		return Reflect.ownKeys(value).every((key) => {
			if (typeof key !== 'string') return false
			const descriptor = Object.getOwnPropertyDescriptor(value, key)
			return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor
		})
	})
	.pipe(
		v.record(nonblankStringPipe, childRequestPipe),
		v.custom(
			(children: Record<string, PipeInput<typeof childRequestPipe>>) => Object.keys(children).length > 0,
			'At least one child is required',
		),
	)

export type PinnedNodeReference = {
	source: string
	package: string
	node: string
	version: string
}
