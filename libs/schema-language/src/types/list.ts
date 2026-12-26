import type { Schema as SchemaInstance, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Type } from '@gorchestra/schema'

import type { ArrayDescriptors } from '../utils/arrays.js'
import { arrayIndexValue } from '../utils/arrays.js'
import { collectChildren } from '../utils/composite.js'
import { minimumLength } from './__rules/minimum-length.js'

export const listType = Type.composite<
	<Value, Async extends boolean>(
		element: SchemaInstance<Value, Record<never, never>, Async>,
	) => ReturnType<TypeAuthoring<Value[], [element: typeof element], Async, { min: typeof minimumLength }>>
>(
	{
		label: 'List',
		async: false,
		arguments: [Argument.schema<unknown, boolean>({ label: 'Element schema' })],
		rules: { min: minimumLength },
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
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { capabilityInputs, invalidResult, protectedArrayFixture, syncSchema } =
		await import('../schema.fixtures.test.js')

	const use = listType.use('list')

	it('declares capability from its child contract', () => {
		const { sync, deferred, uncertain } = capabilityInputs()
		const synchronous = use(sync)
		const asynchronous = use(deferred)
		const indeterminate = use(uncertain)

		expectTypeOf<typeof synchronous.async>().toEqualTypeOf<false>()
		expectTypeOf<typeof asynchronous.async>().toEqualTypeOf<true>()
		expectTypeOf<typeof indeterminate.async>().toEqualTypeOf<boolean>()
		expect([synchronous.async, asynchronous.async, indeterminate.async]).toEqual([false, true, true])
	})

	it('returns a dense new array of child outputs, including holes and empty lists', () => {
		let calls = 0
		const element = syncSchema<string>('element', (value) => {
			calls += 1
			return {
				valid: true,
				value: value === undefined ? 'default' : typeof value === 'string' ? value.trim() : 'other',
			}
		})
		const list = use(element)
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
		const element = syncSchema<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: invalidResult([{ path: [], messages: ['Must be text'] }]),
		)
		const list = use(element)
		expect(list.validate(['ok', 2])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [1], messages: ['Must be text'] }] },
		})
		const sparse: unknown[] = []
		sparse.length = 2
		sparse[1] = 'ok'
		expect(list.validate(sparse)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [0], messages: ['Must be text'] }] },
		})
	})

	it.each([Object.freeze, Object.seal, Object.preventExtensions])(
		'strips extras and returns plain list outputs (%#)',
		(protect) => {
			const input = protectedArrayFixture(protect)
			const text = syncSchema<string>('string', (value) =>
				typeof value === 'string'
					? { valid: true, value: value.trim() }
					: invalidResult([{ path: [], messages: ['Must be text'] }]),
			)
			const result = use(text).validate(input.submitted)

			expect(result).toEqual({ valid: true, value: ['first', 'second'] })
			input.assertPlainOutput(result)
		},
	)
}
