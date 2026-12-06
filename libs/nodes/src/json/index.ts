export { inputPresence } from './input-presence'

export type JSONValue = null | boolean | number | string | readonly JSONValue[] | { readonly [key: string]: JSONValue }

export type MutableJSON<T> = T extends readonly unknown[]
	? { -readonly [K in keyof T]: MutableJSON<T[K]> }
	: T extends object
		? { -readonly [K in keyof T]: MutableJSON<T[K]> }
		: T

export function copyJSON<T>(value: T): T {
	return structuredClone(value)
}
export type JsonValue<T> = T extends null | boolean | number | string
	? T
	: T extends (...args: never[]) => unknown
		? never
		: T extends abstract new (...args: never[]) => unknown
			? never
			: T extends object
				? { readonly [K in keyof T]: JsonValue<T[K]> }
				: never
