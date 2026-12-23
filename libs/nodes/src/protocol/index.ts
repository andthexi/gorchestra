import type { Pipe, PipeInput, PipeOutput } from 'valleyed'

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

export type PinnedNodeReference = {
	source: string
	package: string
	node: string
	version: string
}
