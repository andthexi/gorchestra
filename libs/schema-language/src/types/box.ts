import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { ValidationError, Validator } from '@gorchestra/schema'

import { collectChildren, prefixError } from './shared.js'

export const boxType = Type.from<
	<Value, Async extends boolean>(
		child: SchemaInstance<Value, unknown, Async>,
	) => SchemaInstance<{ value: Value }, Record<never, never>, Async>
>({
	label: 'Box',
	arguments: [Argument.schema({ label: 'Value schema' })],
	compile:
		<Value, Async extends boolean>(
			child: SchemaInstance<Value, unknown, Async>,
		): Validator<{ value: Value }, false, Async> =>
		(value, execution) => {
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
			return collectChildren(
				execution,
				[
					{
						schema: child,
						value: childValue,
						path: (error: ValidationError) => prefixError('value', error).path,
					},
				],
				(values) => {
					Reflect.deleteProperty(descriptors, 'value')
					const output = Object.create(Reflect.getPrototypeOf(box)) as { value: Value }
					Object.defineProperties(output, descriptors)
					Object.defineProperty(output, 'value', {
						value: values[0],
						writable:
							valueDescriptor === undefined ||
							!('writable' in valueDescriptor) ||
							valueDescriptor.writable,
						enumerable: valueDescriptor?.enumerable ?? true,
						configurable: valueDescriptor?.configurable ?? true,
					})
					return output
				},
			) as ReturnType<Validator<{ value: Value }, false, Async>>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns a copied box with child output and prefixes child errors', () => {
		const child = SchemaInstance.from<string>('child', (value) =>
			typeof value === 'string'
				? { valid: true, value: value.trim() }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const box = Language.from({ types: { box: boxType }, codecs: {} })
			.compile()
			.box(child)
		const prototype = { inherited: true }
		const input = Object.create(prototype) as { value: string; extra: string }
		input.value = ' same '
		input.extra = 'extra'
		const result = box.validate(input)
		const expectedOutput = Object.create(prototype) as { value: string; extra: string }
		expectedOutput.value = 'same'
		expectedOutput.extra = 'extra'
		expect(result).toEqual({
			valid: true,
			value: expectedOutput,
		})
		if (result.valid) {
			expect(result.value).not.toBe(input)
			expect(Object.getPrototypeOf(result.value)).toBe(prototype)
		}
		expect(box.validate({ value: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['value'], messages: ['Must be text'] }],
		})
		expect(box.validate({})).toMatchObject({ valid: false })
	})

	it('reads a boxed accessor once and preserves extra descriptors and symbols', () => {
		let reads = 0
		const metadata = Symbol('metadata')
		const prototype = { inherited: true }
		const input = Object.create(prototype) as { value: string; extra: string }
		Object.defineProperty(input, 'value', {
			get: () => ((reads += 1) === 1 ? 'same' : 'changed'),
			enumerable: true,
			configurable: true,
		})
		Object.defineProperty(input, 'extra', {
			value: 'hidden',
			enumerable: false,
			writable: false,
			configurable: false,
		})
		Object.defineProperty(input, metadata, { value: 'symbol', enumerable: false })
		const child = SchemaInstance.from<string>('child', (value) => ({ valid: true, value: String(value) }))
		const box = Language.from({ types: { box: boxType }, codecs: {} })
			.compile()
			.box(child)
		const result = box.validate(input)

		expect(result).toMatchObject({ valid: true })
		expect(reads).toBe(1)
		if (!result.valid) throw new Error('Expected a successful box')
		expect(result.value).not.toBe(input)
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
