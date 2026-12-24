import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { Validator } from '@gorchestra/schema'

export const boxType = Type.from<<Value>(child: Schema<Value>) => Schema<{ value: Value }>>({
	label: 'Box',
	arguments: [Argument.schema({ label: 'Value schema' })],
	compile:
		<Value>(child: Schema<Value>): Validator<{ value: Value }> =>
		(value) => {
			if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'value'))
				return { valid: false, errors: [{ path: [], messages: ['Must be a box'] }] }

			const box = value as { value: unknown }
			const descriptors = Object.getOwnPropertyDescriptors(box)
			Object.setPrototypeOf(descriptors, null)
			const valueDescriptor = descriptors.value
			const childValue =
				valueDescriptor !== undefined && 'value' in valueDescriptor
					? valueDescriptor.value
					: valueDescriptor?.get === undefined
						? undefined
						: Reflect.get(box, 'value')
			const result = child.validate(childValue)
			if (!result.valid)
				return {
					valid: false,
					errors: result.errors.map((error) => ({ ...error, path: ['value', ...error.path] })),
				}
			const prototype = Reflect.getPrototypeOf(box)
			const { value: ignoredValue, ...otherDescriptors } = descriptors
			void ignoredValue
			const output = Object.create(prototype) as { value: Value }
			Object.defineProperties(output, otherDescriptors)
			Object.defineProperty(output, 'value', {
				value: result.value,
				writable: valueDescriptor === undefined || !('writable' in valueDescriptor) || valueDescriptor.writable,
				enumerable: valueDescriptor?.enumerable ?? true,
				configurable: valueDescriptor?.configurable ?? true,
			})
			return { valid: true, value: output }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns new boxes for unchanged child values and prefixes child errors', () => {
		const child = Schema.from<string>('child', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const box = Language.from({ types: { box: boxType }, codecs: {} })
			.compile()
			.box(child)
		const input = { value: 'same' }
		const result = box.validate(input)

		expect(result).toEqual({ valid: true, value: input })
		if (result.valid) expect(result.value).not.toBe(input)
		expect(box.validate({ value: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['value'], messages: ['Must be text'] }],
		})
		expect(box.validate({})).toMatchObject({ valid: false })
	})

	it('always returns a new box, preserves properties and prototypes, and reads its value getter once', () => {
		let reads = 0
		const metadata = Symbol('metadata')
		const prototype = { inherited: true }
		const submitted = Object.create(prototype) as { value: string; extra: string }
		Object.defineProperty(submitted, 'value', {
			get: () => ((reads += 1) === 1 ? 'same' : 'changed'),
			enumerable: true,
			configurable: true,
		})
		Object.defineProperty(submitted, 'extra', {
			value: 'hidden',
			enumerable: false,
			writable: false,
			configurable: false,
		})
		Object.defineProperty(submitted, metadata, { value: 'symbol', enumerable: false })
		const child = Schema.from<string>('child', (value) => ({ valid: true, value: String(value) }))
		const box = Language.from({ types: { box: boxType }, codecs: {} })
			.compile()
			.box(child)
		const result = box.validate(submitted)

		expect(result).toMatchObject({ valid: true })
		expect(reads).toBe(1)
		if (!result.valid) throw new Error('Expected a successful box')
		expect(result.value).not.toBe(submitted)
		expect(result.value.value).toBe('same')
		expect(Object.getPrototypeOf(result.value)).toBe(prototype)
		expect(Object.getOwnPropertyDescriptor(result.value, 'value')).toMatchObject({
			value: 'same',
			enumerable: true,
		})
		expect(Object.getOwnPropertyDescriptor(result.value, 'extra')).toEqual({
			value: 'hidden',
			writable: false,
			enumerable: false,
			configurable: false,
		})
		expect(Reflect.get(result.value, metadata)).toBe('symbol')
	})
}
