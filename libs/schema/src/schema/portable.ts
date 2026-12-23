import { check } from '../argument/shared.js'
import type { PortableValue } from '../shared.js'

function containerDescriptors(value: object): PropertyDescriptorMap {
	const unsupported = () => new Error('Unknown argument requires a codec')
	const array = Array.isArray(value)
	if (!array && Object.getPrototypeOf(value) !== Object.prototype) throw unsupported()
	const descriptors = Object.getOwnPropertyDescriptors(value)
	const keys = Reflect.ownKeys(value)
	if (array) {
		if (keys.length !== value.length + 1) throw unsupported()
		for (let index = 0; index < value.length; index += 1) {
			const descriptor = descriptors[String(index)]
			if (descriptor === undefined || !('value' in descriptor) || !descriptor.enumerable) throw unsupported()
		}
	} else if (
		keys.some((key) => typeof key !== 'string' || !descriptors[key]?.enumerable || !('value' in descriptors[key]))
	) {
		throw unsupported()
	}
	return descriptors
}

export function encodeUnknownArgument(value: unknown, seen = new Set<object>()): PortableValue {
	if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
	if (typeof value === 'number') {
		check(value, (input) => Number.isFinite(input) && !Object.is(input, -0), 'Unknown argument requires a codec')
		return value
	}
	if (typeof value !== 'object' || seen.has(value)) throw new Error('Unknown argument requires a codec')
	const descriptors = containerDescriptors(value)
	seen.add(value)
	return Array.isArray(value)
		? Array.from({ length: value.length }, (_, index) =>
				encodeUnknownArgument(descriptors[String(index)]!.value, seen),
			)
		: Object.fromEntries(
				Object.keys(descriptors).map((key) => [key, encodeUnknownArgument(descriptors[key]!.value, seen)]),
			)
}
