import { PipeError, v, type PipeInput } from 'valleyed'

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
		.any<PipeInput<typeof objectPipe>>()
		.pipe((value) => {
			if (typeof value !== 'object' || value === null || Array.isArray(value))
				return PipeError.root('Must be a plain object', value)
			const prototype = Reflect.getPrototypeOf(value)
			if (prototype !== Object.prototype && prototype !== null)
				return PipeError.root('Must be a plain object', value)
			const errors: PipeError[] = []
			for (const key of Reflect.ownKeys(value)) {
				const descriptor = Object.getOwnPropertyDescriptor(value, key)
				if (typeof key !== 'string' || !expectedKeys.includes(key))
					errors.push(PipeError.root('Unexpected property', undefined, String(key)))
				else if (!descriptor || !descriptor.enumerable || !('value' in descriptor))
					errors.push(PipeError.root('Must be an enumerable data property', undefined, key))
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
