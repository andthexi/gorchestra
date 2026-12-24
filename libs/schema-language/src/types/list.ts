import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { CompiledSchema, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { arrayIndexValue, arrayWithOutputs } from '../shared/array-output.js'
import type { ArrayDescriptors } from '../shared/array-output.js'
import { collectChildren, prefixError } from './shared.js'

export const listType = Type.from<
	<Value, Async extends boolean>(
		element: SchemaInstance<Value, unknown, Async>,
	) => CompiledSchema<SchemaInstance<Value[], { min: typeof minimumLength }, Async>>,
	{ min: typeof minimumLength }
>({
	label: 'List',
	arguments: [Argument.schema({ label: 'Element schema' })],
	rules: { min: minimumLength },
	compile:
		<Value, Async extends boolean>(
			element: SchemaInstance<Value, unknown, Async>,
		): Validator<Value[], false, Async> =>
		(value, execution) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const values = value as unknown[]
			const descriptors = Object.getOwnPropertyDescriptors(values) as unknown as ArrayDescriptors
			const length = descriptors.length.value as number
			const children = Array.from({ length }, (_, index) => ({
				schema: element,
				value: arrayIndexValue(values, descriptors, index),
				path: (error: ValidationError) => prefixError(index, error).path,
			}))
			return collectChildren(
				execution,
				children,
				(outputs) => arrayWithOutputs(values, descriptors, new Map(outputs.entries())) as Value[],
			) as ReturnType<Validator<Value[], false, Async>>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns a dense new array of child outputs, including holes and empty lists', () => {
		let calls = 0
		const element = SchemaInstance.from<string>('element', (value) => {
			calls += 1
			return {
				valid: true,
				value: value === undefined ? 'default' : typeof value === 'string' ? value.trim() : 'other',
			}
		})
		const list = Language.from({ types: { list: listType }, codecs: {} })
			.compile()
			.list(element)
		const empty: unknown[] = []
		const sparse: unknown[] = []
		Object.setPrototypeOf(sparse, { 0: 'inherited' })
		sparse.length = 2
		sparse[1] = ' item '

		const emptyResult = list.validate(empty)
		const sparseResult = list.validate(sparse)
		expect(emptyResult).toEqual({ valid: true, value: [] })
		expect(sparseResult).toEqual({ valid: true, value: ['default', 'item'] })
		if (emptyResult.valid) expect(emptyResult.value).not.toBe(empty)
		if (sparseResult.valid) {
			expect(sparseResult.value).not.toBe(sparse)
			expect(Object.hasOwn(sparseResult.value, 0)).toBe(true)
		}
		expect(calls).toBe(2)
		expect(Object.hasOwn(sparse, 0)).toBe(false)
	})

	it('validates each item and retains its indexed error path', () => {
		const element = SchemaInstance.from<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const list = Language.from({ types: { list: listType }, codecs: {} })
			.compile()
			.list(element)
		expect(list.validate(['ok', 2])).toEqual({
			valid: false,
			errors: [{ path: [1], messages: ['Must be text'] }],
		})
		const sparse: unknown[] = []
		sparse.length = 2
		sparse[1] = 'ok'
		expect(list.validate(sparse)).toEqual({
			valid: false,
			errors: [{ path: [0], messages: ['Must be text'] }],
		})
	})
}
