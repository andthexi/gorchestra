import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { arrayWithOutputs } from './array-output.js'
import type { ValidatedArrayItem } from './array-output.js'

export type ListRules = { min: typeof minimumLength }
export type ListAuthoring = <Value>(element: Schema<Value>) => SchemaWithRules<Schema<Value[]>, ListRules>

export const listType: Type<ListAuthoring, ListRules> = Type.from<ListAuthoring, ListRules>({
	label: 'List',
	arguments: [Argument.schema({ label: 'Element schema' })],
	rules: { min: minimumLength },
	compile:
		<Value>(element: Schema<Value>): Validator<Value[]> =>
		(value) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const errors: ValidationError[] = []
			const validatedItems = new Map<number, ValidatedArrayItem>()
			let hasChangedItem = false
			const values = value as unknown[]
			for (let index = 0; index < values.length; index += 1) {
				const hasItem = Object.hasOwn(values, index)
				const item: unknown = values[index]
				const result = Reflect.apply(element.validate, element, [item])
				if (!result.valid) {
					errors.push(...result.errors.map((error) => ({ ...error, path: [index, ...error.path] })))
					continue
				}
				validatedItems.set(index, { present: hasItem, value: result.value })
				if (hasItem ? !Object.is(result.value, item) : result.value !== undefined) hasChangedItem = true
			}
			if (errors.length > 0) return { valid: false, errors }
			return !hasChangedItem
				? { valid: true, value: value as Value[] }
				: { valid: true, value: arrayWithOutputs(value, validatedItems) as Value[] }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates each item and retains its indexed error path', () => {
		const element = Schema.from<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const list = Language.from({ list: listType }).compile().list(element)
		expect(list.validate(['ok', 2])).toEqual({
			valid: false,
			errors: [{ path: [1], messages: ['Must be text'] }],
		})
	})
}
