import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { Infer, SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { arrayWithOutputs } from './array-output.js'
import type { ValidatedArrayItem } from './array-output.js'

export type TupleRules = { min: typeof minimumLength }
export type TupleValue<Elements extends readonly Schema<unknown, unknown>[]> = {
	-readonly [Index in keyof Elements]: Infer<Elements[Index]>
}
export type TupleAuthoring = <const Elements extends readonly Schema<unknown, unknown>[]>(
	elements: Elements,
) => SchemaWithRules<Schema<TupleValue<Elements>, TupleRules>, TupleRules>

export const tupleType: Type<TupleAuthoring, TupleRules> = Type.from<TupleAuthoring, TupleRules>({
	label: 'Tuple',
	arguments: [Argument.list(Argument.schema(), { label: 'Element schemas' })],
	rules: { min: minimumLength },
	compile:
		<const Elements extends readonly Schema<unknown, unknown>[]>(
			elements: Elements,
		): Validator<TupleValue<Elements>> =>
		(value) => {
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

			const errors: ValidationError[] = []
			const transformedItems = new Map<number, ValidatedArrayItem>()
			let hasChangedItem = false
			for (const [index, element] of elements.entries()) {
				const hasItem = Object.hasOwn(values, index)
				const item = values[index]
				const result = Reflect.apply(element.validate, element, [item])
				if (!result.valid) {
					errors.push(...result.errors.map((error) => ({ ...error, path: [index, ...error.path] })))
					continue
				}
				transformedItems.set(index, { present: hasItem, value: result.value })
				if (hasItem ? !Object.is(result.value, item) : result.value !== undefined) hasChangedItem = true
			}
			if (errors.length > 0) return { valid: false, errors }
			return !hasChangedItem
				? { valid: true, value: value as TupleValue<Elements> }
				: { valid: true, value: arrayWithOutputs(value, transformedItems) as TupleValue<Elements> }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates tuple positions and exact heterogeneous length', () => {
		const element = Schema.from<string>('element', (value) =>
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
