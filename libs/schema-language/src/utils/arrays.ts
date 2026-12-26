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

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('names the length unit for strings and arrays', () => {
		expect(lengthyType('text')).toBe('character')
		expect(lengthyType([])).toBe('item')
	})

	it('reads snapshotted own indexes and treats holes as undefined', () => {
		const input: unknown[] = ['before']
		input.length = 2
		const descriptors = Object.getOwnPropertyDescriptors(input) as unknown as ArrayDescriptors
		input[0] = 'after'
		expect(arrayIndexValue(input, descriptors, 0)).toBe('before')
		expect(arrayIndexValue(input, descriptors, 1)).toBeUndefined()
	})

	it('invokes an indexed getter with the original array as its receiver', () => {
		const input: unknown[] = []
		Object.defineProperty(input, '0', {
			get(this: unknown[]) {
				return this[1]
			},
		})
		input[1] = 'value'
		const descriptors = Object.getOwnPropertyDescriptors(input) as unknown as ArrayDescriptors
		expect(arrayIndexValue(input, descriptors, 0)).toBe('value')
	})
}
