import { PipeError, type PipeError as ValleyedPipeError, v, type PipeInput } from 'valleyed'

import type { JSONValue } from './index.js'

export const nonblankStringPipe = v
	.string()
	.pipe(v.custom((value) => typeof value === 'string' && value.trim().length > 0, 'Must not be blank'))

export function strictObjectPipe<Branches extends Parameters<typeof v.object>[0]>(
	branches: Branches,
): ReturnType<typeof v.object<Branches>> {
	const objectPipe = v.object(branches)
	const expectedKeys = Object.keys(branches)
	return v
		.define<PipeInput<typeof objectPipe>, PipeInput<typeof objectPipe>>((value) => {
			if (typeof value !== 'object' || value === null || Array.isArray(value))
				return PipeError.root('Must be a plain object', value)
			const prototype = Reflect.getPrototypeOf(value)
			if (prototype !== Object.prototype && prototype !== null)
				return PipeError.root('Must be a plain object', value)
			const errors: ValleyedPipeError[] = []
			for (const key of Reflect.ownKeys(value)) {
				const path = String(key)
				const descriptor = Object.getOwnPropertyDescriptor(value, key)
				const propertyValue: unknown = descriptor && 'value' in descriptor ? descriptor.value : undefined
				if (typeof key !== 'string' || !expectedKeys.includes(key)) {
					errors.push(PipeError.root('Unexpected property', propertyValue, path))
				} else if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
					errors.push(PipeError.root('Must be an enumerable data property', propertyValue, path))
				}
			}
			return errors.length > 0 ? PipeError.rootFrom(errors) : value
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
	.record(nonblankStringPipe, childRequestPipe)
	.pipe(v.custom((children) => Object.keys(children).length > 0, 'At least one child is required'))
