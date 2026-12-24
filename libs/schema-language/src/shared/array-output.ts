type ArrayDescriptors = PropertyDescriptorMap & { length: PropertyDescriptor }

export type { ArrayDescriptors }

export function arrayIndexValue(source: unknown[], descriptors: ArrayDescriptors, index: number): unknown {
	const descriptor = descriptors[String(index)]
	if (descriptor === undefined) return undefined
	if ('value' in descriptor) return descriptor.value
	return descriptor.get?.call(source)
}

function arrayProperties(descriptors: ArrayDescriptors, items: ReadonlyMap<number, unknown>): PropertyDescriptorMap {
	const properties = Object.create(null) as PropertyDescriptorMap
	for (const key of Reflect.ownKeys(descriptors)) {
		if (key !== 'length') Reflect.set(properties, key, Reflect.get(descriptors, key))
	}
	for (const [index, value] of items) {
		const key = String(index)
		const descriptor = descriptors[key]
		Object.defineProperty(properties, key, {
			value: {
				value,
				writable:
					descriptor !== undefined && 'writable' in descriptor
						? descriptor.writable
						: (descriptor?.configurable ?? true),
				enumerable: descriptor?.enumerable ?? true,
				configurable: descriptor?.configurable ?? true,
			},
			enumerable: true,
		})
	}
	return properties
}

function restoreArrayIntegrity(source: unknown[], output: unknown[]): void {
	if (Object.isFrozen(source)) Object.freeze(output)
	else if (Object.isSealed(source)) Object.seal(output)
	else if (!Object.isExtensible(source)) Object.preventExtensions(output)
}

export function arrayWithOutputs(
	source: unknown[],
	descriptors: ArrayDescriptors,
	items: ReadonlyMap<number, unknown>,
): unknown[] {
	const output: unknown[] = []
	Object.setPrototypeOf(output, Reflect.getPrototypeOf(source))
	Object.defineProperties(output, arrayProperties(descriptors, items))
	Object.defineProperty(output, 'length', descriptors.length)
	restoreArrayIntegrity(source, output)
	return output
}
