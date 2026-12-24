import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { arrayIndexValue, arrayWithOutputs } from '../shared/array-output.js'
import type { ArrayDescriptors } from '../shared/array-output.js'

export const listType = Type.from<
	<Value>(element: Schema<Value>) => SchemaWithRules<Schema<Value[]>, { min: typeof minimumLength }>,
	{ min: typeof minimumLength }
>({
	label: 'List',
	arguments: [Argument.schema({ label: 'Element schema' })],
	rules: { min: minimumLength },
	compile:
		<Value>(element: Schema<Value>): Validator<Value[]> =>
		(value) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const errors: ValidationError[] = []
			const values = value as unknown[]
			const descriptors = Object.getOwnPropertyDescriptors(values) as unknown as ArrayDescriptors
			const length = descriptors.length.value as number
			const validatedItems = new Map<number, unknown>()
			for (let index = 0; index < length; index += 1) {
				const item = arrayIndexValue(values, descriptors, index)
				const result = element.validate(item)
				if (!result.valid) {
					errors.push(...result.errors.map((error) => ({ ...error, path: [index, ...error.path] })))
					continue
				}
				validatedItems.set(index, result.value)
			}
			if (errors.length > 0) return { valid: false, errors }
			return { valid: true, value: arrayWithOutputs(values, descriptors, validatedItems) as Value[] }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns a new array for unchanged child values and validates indexed errors', () => {
		const same = Schema.from<string>('same', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value : 'same',
		}))
		const unchangedList = Language.from({ types: { list: listType }, codecs: {} })
			.compile()
			.list(same)
		const input = ['same']
		const result = unchangedList.validate(input)
		const rejectingList = Language.from({ types: { list: listType }, codecs: {} })
			.compile()
			.list(
				Schema.from<string>('string', (value) =>
					typeof value === 'string'
						? { valid: true, value }
						: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
				),
			)

		expect(result).toEqual({ valid: true, value: ['same'] })
		if (result.valid) expect(result.value).not.toBe(input)
		expect(rejectingList.validate(['ok', 2])).toEqual({
			valid: false,
			errors: [{ path: [1], messages: ['Must be text'] }],
		})
	})

	it('validates holes as undefined and returns dense new arrays, including empty lists', () => {
		let calls = 0
		const element = Schema.from<string>('element', (value) => {
			calls += 1
			return { valid: true, value: value === undefined ? 'default' : typeof value === 'string' ? value : 'other' }
		})
		const list = Language.from({ types: { list: listType }, codecs: {} })
			.compile()
			.list(element)
		const empty: unknown[] = []
		const sparse: unknown[] = []
		Object.setPrototypeOf(sparse, { 0: 'inherited' })
		sparse.length = 2
		sparse[1] = undefined

		const emptyResult = list.validate(empty)
		const sparseResult = list.validate(sparse)
		expect(emptyResult).toEqual({ valid: true, value: [] })
		expect(sparseResult).toEqual({ valid: true, value: ['default', 'default'] })
		expect(emptyResult.valid && emptyResult.value).not.toBe(empty)
		expect(sparseResult.valid && sparseResult.value).not.toBe(sparse)
		if (sparseResult.valid) {
			expect(Object.hasOwn(sparseResult.value, 0)).toBe(true)
			expect(Object.hasOwn(sparseResult.value, 1)).toBe(true)
		}
		expect(calls).toBe(2)
		expect(sparse).toHaveLength(2)
		expect(Object.hasOwn(sparse, 0)).toBe(false)
		expect(Object.getPrototypeOf(sparse)).not.toBe(Object.prototype)
	})

	it('rejects holes as undefined and reports their original indexes', () => {
		const element = Schema.from<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const list = Language.from({ types: { list: listType }, codecs: {} })
			.compile()
			.list(element)
		const sparse: unknown[] = []
		sparse.length = 2
		sparse[1] = 'ok'

		expect(list.validate(sparse)).toEqual({
			valid: false,
			errors: [{ path: [0], messages: ['Must be text'] }],
		})
	})
}
