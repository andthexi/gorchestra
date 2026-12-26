import { PipeError, v } from 'valleyed'
import type { PipeInput } from 'valleyed'

import type { ChildRequest } from './index.js'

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
	node: v.or([nodeReferencePipe, pinnedNodeReferencePipe]),
	input: v.optional(v.any<unknown>()),
})

export const childRequestsPipe = v
	.custom<Record<string, ChildRequest>>((children) => {
		if (typeof children !== 'object' || children === null || Array.isArray(children)) return false
		const prototype = Reflect.getPrototypeOf(children)
		if (prototype !== Object.prototype && prototype !== null) return false
		return Reflect.ownKeys(children).every((key) => {
			const descriptor = Object.getOwnPropertyDescriptor(children, key)
			return typeof key === 'string' && descriptor?.enumerable === true && 'value' in descriptor
		})
	}, 'Children must have enumerable string-keyed data properties')
	.pipe(v.record(nonblankStringPipe, childRequestPipe))
	.pipe(v.custom((children) => Object.keys(children).length > 0, 'At least one child is required'))
