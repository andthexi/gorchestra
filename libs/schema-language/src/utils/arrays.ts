export type ArrayDescriptors = PropertyDescriptorMap & { length: PropertyDescriptor }

export function lengthyType(value: string | Array<unknown>) {
	return typeof value === 'string' ? 'character' : 'item'
}

export function arrayIndexValue(source: unknown[], descriptors: ArrayDescriptors, index: number): unknown {
	const descriptor = descriptors[String(index)]
	if (descriptor === undefined) return undefined
	if ('value' in descriptor) return descriptor.value
	return descriptor.get?.call(source)
}
