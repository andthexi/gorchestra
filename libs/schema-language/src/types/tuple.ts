import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { Infer, SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { arrayIndexValue, arrayWithOutputs } from '../shared/array-output.js'
import type { ArrayDescriptors } from '../shared/array-output.js'
import { collectChildren, prefixError } from './shared.js'

type TupleValue<Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]> = {
	-readonly [Index in keyof Elements]: Infer<Elements[Index]>
}
type TupleCapability<Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]> =
	number extends Elements['length'] ? boolean : true extends Elements[number]['async'] ? true : false
export const tupleType = Type.from<
	<const Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]>(
		elements: Elements,
	) => SchemaWithRules<
		SchemaInstance<
			{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> },
			{ min: typeof minimumLength },
			number extends Elements['length'] ? boolean : true extends Elements[number]['async'] ? true : false
		>,
		{ min: typeof minimumLength }
	>,
	{ min: typeof minimumLength }
>({
	label: 'Tuple',
	arguments: [Argument.list(Argument.schema(), { label: 'Element schemas' })],
	rules: { min: minimumLength },
	compile:
		<const Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]>(
			elements: Elements,
		): Validator<TupleValue<Elements>, false, TupleCapability<Elements>> =>
		(value, execution) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const values = value as unknown[]
			if (values.length !== elements.length)
				return {
					valid: false,
					errors: [
						{
							path: [],
							messages: [
								`Must be a tuple of exactly ${elements.length} ${elements.length === 1 ? 'element' : 'elements'}`,
							],
						},
					],
				}

			const descriptors = Object.getOwnPropertyDescriptors(values) as unknown as ArrayDescriptors
			const children = elements.map((element, index) => ({
				schema: element,
				value: arrayIndexValue(values, descriptors, index),
				path: (error: ValidationError) => prefixError(index, error).path,
			}))
			return collectChildren(
				execution,
				children,
				(outputs) => arrayWithOutputs(values, descriptors, new Map(outputs.entries())) as TupleValue<Elements>,
			) as ReturnType<Validator<TupleValue<Elements>, false, TupleCapability<Elements>>>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns dense new tuple arrays and validates sparse positions as undefined', () => {
		const optional = SchemaInstance.from<string | undefined>('optional', (value) => ({
			valid: true,
			value: value === undefined ? 'default' : typeof value === 'string' ? value.trim() : 'other',
		}))
		const tuple = Language.from({ tuple: tupleType })
			.compile()
			.tuple([optional] as const)
		const emptyInput: unknown[] = []
		const emptyTuple = Language.from({ tuple: tupleType })
			.compile()
			.tuple([] as const)
		const sparse: unknown[] = []
		sparse.length = 1
		const emptyResult = emptyTuple.validate(emptyInput)
		const sparseResult = tuple.validate(sparse)
		expect(emptyResult).toEqual({ valid: true, value: [] })
		expect(sparseResult).toEqual({ valid: true, value: ['default'] })
		if (emptyResult.valid) expect(emptyResult.value).not.toBe(emptyInput)
		if (sparseResult.valid) {
			expect(sparseResult.value).not.toBe(sparse)
			expect(Object.hasOwn(sparseResult.value, 0)).toBe(true)
		}
		expect(Object.hasOwn(sparse, 0)).toBe(false)
		expect(tuple.validate([])).toEqual({
			valid: false,
			errors: [{ path: [], messages: ['Must be a tuple of exactly 1 element'] }],
		})
	})

	it('validates tuple positions and exact heterogeneous length', () => {
		const element = SchemaInstance.from<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const tuple = Language.from({ tuple: tupleType })
			.compile()
			.tuple([element] as const)
		expect(tuple.validate([2])).toEqual({ valid: false, errors: [{ path: [0], messages: ['Must be text'] }] })
		expect(tuple.validate(['ok', 'extra'])).toMatchObject({ valid: false })
	})
}
