import type { Schema as SchemaInstance, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

import type { ArrayDescriptors } from '../utils/arrays.js'
import { arrayIndexValue } from '../utils/arrays.js'
import { collectChildren } from '../utils/composite.js'
import { hasLength } from './__rules/has-length.js'
import { maximumLength } from './__rules/maximum-length.js'
import { minimumLength } from './__rules/minimum-length.js'

export const listType = Type.composite<
	<Value, Async extends boolean>(
		element: SchemaInstance<Value, Record<never, never>, Async>,
	) => ReturnType<
		TypeAuthoring<
			Value[],
			[element: typeof element],
			Async,
			{ min: typeof minimumLength; max: typeof maximumLength; has: typeof hasLength }
		>
	>
>(
	{
		label: 'List',
		async: false,
		arguments: [Argument.schema<unknown, boolean>({ label: 'Element schema' })],
		guarantee: Guarantee.none(),
		rules: { min: minimumLength, max: maximumLength, has: hasLength },
		compile:
			<Value, Async extends boolean>(element: SchemaInstance<Value, Record<never, never>, Async>) =>
			(value, execution) => {
				if (!Array.isArray(value)) return execution.invalid([{ path: [], messages: ['is not an array'] }])

				const descriptors = Object.getOwnPropertyDescriptors(value) as unknown as ArrayDescriptors
				const length = descriptors.length.value as number
				const children = Array.from({ length }, (_, index) => ({
					schema: element,
					value: arrayIndexValue(value, descriptors, index),
					path: [index],
				}))
				return collectChildren(execution, children, (outputs) => outputs as Value[])
			},
	},
	(element) => element.async,
)

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const { stringType } = await import('./string/index.js')
	const use = listType.use('list')
	const string = stringType.use('string')

	it('accepts lists of strings, including empty lists, and exposes length rules', () => {
		const list = use(string())
		for (const value of [[], ['one'], ['one', 'two']]) expect(list.validate(value)).toEqual({ valid: true, value })
		expect(list.max(2).validate(['one', 'two'])).toEqual({ valid: true, value: ['one', 'two'] })
		expect(list.has(2).validate(['one', 'two'])).toEqual({ valid: true, value: ['one', 'two'] })
	})

	it('rejects non-arrays and invalid items', () => {
		const list = use(string())
		for (const value of [undefined, null, 1, true, 'one', {}])
			expect(list.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not an array'] }] },
			})
		expect(list.validate(['one', 2])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [1], messages: ['is not a string'] }] },
		})
	})

	it('returns only validated indexed items in a new array', () => {
		const input = Object.assign(['one', 'two'], { extra: 'discarded' })
		const result = use(string()).validate(input)
		expect(result).toEqual({ valid: true, value: ['one', 'two'] })
		if (result.valid) {
			expect(result.value).not.toBe(input)
			expect(Reflect.ownKeys(result.value)).toEqual(['0', '1', 'length'])
		}
	})
}
