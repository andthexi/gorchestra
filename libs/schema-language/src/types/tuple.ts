import type { SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

import type { ArrayDescriptors } from '../utils/arrays.js'
import { arrayIndexValue } from '../utils/arrays.js'
import type { ChildSchema } from '../utils/composite.js'
import { childArgument, collectChildren } from '../utils/composite.js'

type TupleValue<Elements extends readonly ChildSchema[]> = {
	-readonly [Index in keyof Elements]: SchemaValue<Elements[Index]>
}

export const tupleType = Type.composite<
	<const Elements extends readonly ChildSchema[]>(
		elements: Elements,
	) => ReturnType<
		TypeAuthoring<
			{ -readonly [Index in keyof Elements]: SchemaValue<Elements[Index]> },
			[elements: Elements],
			number extends Elements['length']
				? boolean
				: true extends {
							[Index in keyof Elements]: [Elements[Index]['async']] extends [true] ? true : false
					  }[number]
					? true
					: true extends {
								[Index in keyof Elements]: boolean extends Elements[Index]['async'] ? true : false
						  }[number]
						? boolean
						: false,
			Record<never, never>
		>
	>
>(
	{
		label: 'Tuple',
		async: false,
		guarantee: Guarantee.none(),
		arguments: [Argument.list(childArgument, { label: 'Element schemas' })],
		compile:
			<const Elements extends readonly ChildSchema[]>(elements: Elements) =>
			(value, execution) => {
				if (!Array.isArray(value)) return execution.invalid([{ path: [], messages: ['is not an array'] }])

				if (value.length !== elements.length)
					return execution.invalid([
						{
							path: [],
							messages: [
								`must be a tuple of exactly ${elements.length} ${elements.length === 1 ? 'element' : 'elements'}`,
							],
						},
					])

				const descriptors = Object.getOwnPropertyDescriptors(value) as unknown as ArrayDescriptors
				const schemas: readonly ChildSchema[] = elements
				const children = schemas.map((element, index) => ({
					schema: element,
					value: arrayIndexValue(value, descriptors, index),
					path: [index],
				}))
				return collectChildren(execution, children, (outputs) => outputs as TupleValue<Elements>)
			},
	},
	(elements: readonly ChildSchema[]) => elements.some((element) => element.async),
)

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const { stringType } = await import('./string/index.js')
	const { numberType } = await import('./number/index.js')
	const use = tupleType.use('tuple')
	const string = stringType.use('string')
	const number = numberType.use('number')

	it('accepts heterogeneous tuples and empty tuples', () => {
		const input = ['Ada', 37]
		const result = use([string(), number()]).validate(input)
		expect(result).toEqual({ valid: true, value: ['Ada', 37] })
		if (result.valid) expect(result.value).not.toBe(input)
		expect(use([]).validate([])).toEqual({ valid: true, value: [] })
	})

	it('rejects non-arrays and requires exact tuple length', () => {
		const tuple = use([string(), number()])
		for (const value of [undefined, null, 1, 'Ada', {}])
			expect(tuple.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not an array'] }] },
			})
		for (const value of [[], ['Ada'], ['Ada', 37, 'extra']])
			expect(tuple.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['must be a tuple of exactly 2 elements'] }] },
			})
	})

	it('validates each position against its declared Type', () => {
		const tuple = use([string(), number()])
		expect(tuple.validate([37, 37])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [0], messages: ['is not a string'] }] },
		})
		expect(tuple.validate(['Ada', '37'])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [1], messages: ['is not a number'] }] },
		})
	})
}
