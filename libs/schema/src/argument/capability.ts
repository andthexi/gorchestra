import type { Schema } from '../schema/index.js'
import type { ArgumentDescription } from '../shared.js'
import type { Arguments } from './index.js'
import { checkedDescriptor } from './shared.js'

export type ArgumentAsync<Value> =
	Value extends Schema<unknown, unknown, infer Async>
		? Async
		: Value extends readonly unknown[]
			? true extends { [Key in keyof Value]: [ArgumentAsync<Value[Key]>] extends [true] ? true : false }[number]
				? true
				: AnyAsync<ArgumentAsync<Value[number]>>
			: Value extends Record<string, unknown>
				? true extends {
						[Key in keyof Value]: [ArgumentAsync<Value[Key]>] extends [true] ? true : false
					}[keyof Value]
					? true
					: AnyAsync<ArgumentAsync<Value[keyof Value]>>
				: false
export type AnyAsync<Async> = [Async] extends [never]
	? false
	: [Async] extends [false]
		? false
		: [Async] extends [true]
			? true
			: boolean

export function argumentCapability(values: readonly unknown[], descriptors: Arguments): boolean {
	return descriptors.some((descriptor, index) =>
		argumentValueCapability(values[index], checkedDescriptor(descriptor)),
	)
}

function argumentValueCapability(value: unknown, descriptor: ArgumentDescription): boolean {
	switch (descriptor.type) {
		case 'optional':
			return value === undefined ? false : argumentValueCapability(value, descriptor.argument)
		case 'schema':
			return (value as Schema<unknown, unknown, boolean>).async
		case 'list':
			return (value as readonly unknown[]).some((item) => argumentValueCapability(item, descriptor.argument))
		case 'record':
			return Object.values(value as Record<string, unknown>).some((item) =>
				argumentValueCapability(item, descriptor.argument),
			)
		case 'string':
		case 'number':
		case 'boolean':
			return false
		default:
			throw new Error('Invalid Argument descriptor')
	}
}
