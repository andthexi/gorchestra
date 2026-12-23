export type ValidatedArrayItem = { present: boolean; value: unknown }

type ArrayDescriptors = ReturnType<typeof Object.getOwnPropertyDescriptors>
type ArrayProperties = Omit<ArrayDescriptors, 'length'>

function arrayProperties(
	descriptors: ArrayDescriptors,
	items: ReadonlyMap<number, ValidatedArrayItem>,
): ArrayProperties {
	const { length: ignoredLength, ...properties } = descriptors
	void ignoredLength
	for (const [index, item] of items) {
		const key = String(index)
		const descriptor = descriptors[key]
		if (!item.present && item.value === undefined) continue
		if (descriptor !== undefined && 'value' in descriptor && Object.is(descriptor.value, item.value)) continue
		properties[key] = {
			value: item.value,
			writable:
				descriptor !== undefined && 'writable' in descriptor
					? descriptor.writable
					: (descriptor?.configurable ?? true),
			enumerable: descriptor?.enumerable ?? true,
			configurable: descriptor?.configurable ?? true,
		}
	}
	return properties
}

function restoreArrayIntegrity(source: unknown[], output: unknown[]): void {
	if (Object.isFrozen(source)) Object.freeze(output)
	else if (Object.isSealed(source)) Object.seal(output)
	else if (!Object.isExtensible(source)) Object.preventExtensions(output)
}

export function arrayWithOutputs(source: unknown[], items: ReadonlyMap<number, ValidatedArrayItem>): unknown[] {
	const descriptors = Object.getOwnPropertyDescriptors(source)
	const lengthDescriptor = descriptors.length
	const output: unknown[] = []
	Object.setPrototypeOf(output, Reflect.getPrototypeOf(source))
	Object.defineProperties(output, arrayProperties(descriptors, items))
	Object.defineProperty(output, 'length', lengthDescriptor)
	restoreArrayIntegrity(source, output)
	return output
}
