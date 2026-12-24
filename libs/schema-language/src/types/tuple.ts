import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { Infer, SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { collectChildren, prefixError } from './shared.js'

export type TupleRules = { min: typeof minimumLength }
export type TupleValue<Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]> = {
	-readonly [Index in keyof Elements]: Infer<Elements[Index]>
}
export type TupleCapability<Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]> =
	number extends Elements['length'] ? boolean : true extends Elements[number]['async'] ? true : false
export type TupleAuthoring = <const Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]>(
	elements: Elements,
) => SchemaWithRules<SchemaInstance<TupleValue<Elements>, TupleRules, TupleCapability<Elements>>, TupleRules>

export const tupleType: Type<TupleAuthoring, TupleRules> = Type.from<TupleAuthoring, TupleRules>({
	label: 'Tuple',
	arguments: [Argument.list(Argument.schema(), { label: 'Element schemas' })],
	rules: { min: minimumLength },
	compile:
		<const Elements extends readonly SchemaInstance<unknown, unknown, boolean>[]>(
			elements: Elements,
		): Validator<TupleValue<Elements>, false, TupleCapability<Elements>> =>
		(value, execution) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const values = value as readonly unknown[]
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

			const children = elements.map((element, index) => ({
				schema: element,
				value: values[index],
				path: (error: ValidationError) => prefixError(index, error).path,
			}))
			return collectChildren(execution, children, value as TupleValue<Elements>) as ReturnType<
				Validator<TupleValue<Elements>, false, TupleCapability<Elements>>
			>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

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
