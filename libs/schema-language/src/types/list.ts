import { type Schema as SchemaInstance, type TypeAuthoring } from '@gorchestra/schema'
import { Argument, Type } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { collectChildren } from '../shared/arguments.js'
import { type ArrayDescriptors } from '../shared/arrays.js'
import { arrayIndexValue, arrayWithOutputs } from '../shared/arrays.js'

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
				if (!Array.isArray(value)) return execution.invalid([{ path: [], messages: ['Must be an array'] }])

				const descriptors = Object.getOwnPropertyDescriptors(value) as unknown as ArrayDescriptors
				const length = descriptors.length.value as number
				const children = Array.from({ length }, (_, index) => ({
					schema: element,
					value: arrayIndexValue(value, descriptors, index),
					path: [index],
				}))
				return collectChildren(
					execution,
					children,
					(outputs) => arrayWithOutputs(value, descriptors, new Map(outputs.entries())) as Value[],
				)
			},
	},
	(element) => element.async,
)

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { capabilityInputs, invalidResult, syncSchema } = await import('../schema.fixtures.test.js')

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

	it('preserves array descriptors and validates indexed getters once when composing list outputs', () => {
		let reads = 0
		const metadata = Symbol('metadata')
		const submitted: unknown[] = []
		Object.setPrototypeOf(submitted, { inheritedIndex: 'ignored' })
		Object.defineProperty(submitted, '0', {
			get: () => ((reads += 1) === 1 ? ' first ' : 'changed on repeat'),
			enumerable: true,
			configurable: true,
		})
		Object.defineProperty(submitted, '1', {
			value: ' second ',
			writable: true,
			enumerable: true,
			configurable: true,
		})
		Object.defineProperty(submitted, 'label', { value: 'custom', enumerable: false })
		Object.defineProperty(submitted, metadata, { value: 'symbol', enumerable: false })
		Object.freeze(submitted)
		const text = syncSchema<string>('string', (value) =>
			typeof value === 'string'
				? { valid: true, value: value.trim() }
				: invalidResult([{ path: [], messages: ['Must be text'] }]),
		)
		const result = use(text).validate(submitted)

		expect(result).toEqual({ valid: true, value: ['first', 'second'] })
		expect(reads).toBe(1)
		if (!result.valid) throw new Error('Expected transformed list')
		expect(result.value).not.toBe(submitted)
		expect(Object.getPrototypeOf(result.value)).toBe(Object.getPrototypeOf(submitted))
		expect(Object.getOwnPropertyDescriptor(result.value, '0')).toMatchObject({ value: 'first' })
		expect(Object.getOwnPropertyDescriptor(result.value, 'label')).toMatchObject({
			value: 'custom',
			enumerable: false,
		})
		expect(Object.getOwnPropertyDescriptor(result.value, metadata)).toMatchObject({
			value: 'symbol',
			enumerable: false,
		})
		expect(Object.isFrozen(result.value)).toBe(true)
		expect(Object.getOwnPropertyDescriptor(submitted, '0')?.get !== undefined).toBe(true)
	})
}
