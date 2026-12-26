import type { Schema as SchemaInstance, SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Type } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { childArgument, collectChildren } from '../shared/arguments.js'
import type { ChildSchema } from '../shared/arguments.js'
import type { ArrayDescriptors } from '../shared/arrays.js'
import { arrayIndexValue, arrayWithOutputs } from '../shared/arrays.js'

type TupleValue<Elements extends readonly ChildSchema[]> = {
	-readonly [Index in keyof Elements]: SchemaValue<Elements[Index]>
}
type TupleCapability<Elements extends readonly ChildSchema[]> = number extends Elements['length']
	? boolean
	: true extends { [Index in keyof Elements]: [Elements[Index]['async']] extends [true] ? true : false }[number]
		? true
		: true extends { [Index in keyof Elements]: boolean extends Elements[Index]['async'] ? true : false }[number]
			? boolean
			: false

export const tupleType = Type.composite<
	<const Elements extends readonly ChildSchema[]>(
		elements: Elements,
	) => ReturnType<
		TypeAuthoring<
			TupleValue<Elements>,
			[elements: Elements],
			TupleCapability<Elements>,
			{ min: typeof minimumLength }
		>
	>
>(
	{
		label: 'Tuple',
		async: false,
		arguments: [Argument.list(childArgument, { label: 'Element schemas' })],
		rules: { min: minimumLength },
		compile:
			<const Elements extends readonly ChildSchema[]>(elements: Elements) =>
			(value, execution) => {
				if (!Array.isArray(value)) return execution.invalid([{ path: [], messages: ['Must be an array'] }])

				if (value.length !== elements.length)
					return execution.invalid([
						{
							path: [],
							messages: [
								`Must be a tuple of exactly ${elements.length} ${elements.length === 1 ? 'element' : 'elements'}`,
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
				return collectChildren(
					execution,
					children,
					(outputs) =>
						arrayWithOutputs(value, descriptors, new Map(outputs.entries())) as TupleValue<Elements>,
				)
			},
	},
	(elements: readonly ChildSchema[]) => elements.some((element) => element.async),
)

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { capabilityInputs, invalidResult, syncSchema } = await import('../schema.fixtures.test.js')

	const use = tupleType.use('tuple')

	it('declares sync, async, and indeterminate child capabilities', () => {
		const { sync, deferred, uncertain } = capabilityInputs()
		const synchronous = use([sync])
		const asynchronous = use([deferred])
		const indeterminate = use([uncertain])
		const mixed = use([uncertain, deferred])
		const empty = use([])
		const children: readonly SchemaInstance<string, Record<never, never>, boolean>[] = [uncertain]
		const open = use(children)

		expectTypeOf<typeof synchronous.async>().toEqualTypeOf<false>()
		expectTypeOf<typeof asynchronous.async>().toEqualTypeOf<true>()
		expectTypeOf<typeof indeterminate.async>().toEqualTypeOf<boolean>()
		expectTypeOf<typeof mixed.async>().toEqualTypeOf<true>()
		expectTypeOf<typeof empty.async>().toEqualTypeOf<false>()
		expectTypeOf<typeof open.async>().toEqualTypeOf<boolean>()
		expect([
			synchronous.async,
			asynchronous.async,
			indeterminate.async,
			mixed.async,
			empty.async,
			open.async,
		]).toEqual([false, true, true, true, false, true])
	})

	it('returns dense new tuple arrays and validates sparse positions as undefined', () => {
		const optional = syncSchema<string | undefined>('optional', (value) => ({
			valid: true,
			value: value === undefined ? 'default' : typeof value === 'string' ? value.trim() : 'other',
		}))
		const tuple = use([optional])
		const emptyInput: unknown[] = []
		const emptyTuple = use([])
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
		expect(tuple.validate([])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['Must be a tuple of exactly 1 element'] }] },
		})
	})

	it('returns new arrays for empty tuples', () => {
		const tuple = use([] as const)
		const input: unknown[] = []
		const result = tuple.validate(input)

		expect(result).toEqual({ valid: true, value: [] })
		if (result.valid) expect(result.value).not.toBe(input)
	})

	it('validates tuple holes as undefined and returns dense new arrays', () => {
		const optional = syncSchema<string | undefined>('optional', (value) => ({
			valid: true,
			value: value === undefined ? 'default' : typeof value === 'string' ? value : 'other',
		}))
		const tuple = use([optional])
		const sparse: unknown[] = []
		sparse.length = 1

		const result = tuple.validate(sparse)
		expect(result).toEqual({ valid: true, value: ['default'] })
		if (result.valid) {
			expect(result.value).not.toBe(sparse)
			expect(Object.hasOwn(result.value, 0)).toBe(true)
		}
		expect(Object.hasOwn(sparse, 0)).toBe(false)

		const rejecting = use([
			syncSchema<string>('required', (value) =>
				typeof value === 'string'
					? { valid: true, value }
					: invalidResult([{ path: [], messages: ['Must be text'] }]),
			),
		])
		expect(rejecting.validate(sparse)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [0], messages: ['Must be text'] }] },
		})
	})

	it('validates tuple positions and exact heterogeneous length', () => {
		const element = syncSchema<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: invalidResult([{ path: [], messages: ['Must be text'] }]),
		)
		const tuple = use([element] as const)
		expect(tuple.validate([2])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [0], messages: ['Must be text'] }] },
		})
		const input = ['ok']
		const result = tuple.validate(input)
		expect(result).toEqual({ valid: true, value: input })
		if (result.valid) expect(result.value).not.toBe(input)
		expect(tuple.validate(['ok', 'extra'])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['Must be a tuple of exactly 1 element'] }] },
		})
	})

	it('preserves array descriptors and validates indexed getters once when composing tuple outputs', () => {
		let reads = 0
		const submitted: unknown[] = []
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
		Object.defineProperty(submitted, 'extra', { value: 'retained', enumerable: false })
		Object.freeze(submitted)
		const text = syncSchema<string>('string', (value) =>
			typeof value === 'string'
				? { valid: true, value: value.trim() }
				: invalidResult([{ path: [], messages: ['Must be text'] }]),
		)
		const result = use([text, text] as const).validate(submitted)

		expect(result).toEqual({ valid: true, value: ['first', 'second'] })
		expect(reads).toBe(1)
		if (!result.valid) throw new Error('Expected transformed tuple')
		expect(result.value).not.toBe(submitted)
		expect(Object.getPrototypeOf(result.value)).toBe(Object.getPrototypeOf(submitted))
		expect(Object.getOwnPropertyDescriptor(result.value, '0')).toMatchObject({ value: 'first' })
		expect(Object.getOwnPropertyDescriptor(result.value, 'extra')).toMatchObject({
			value: 'retained',
			enumerable: false,
		})
		expect(Object.isFrozen(result.value)).toBe(true)
		expect(Object.getOwnPropertyDescriptor(submitted, '0')?.get !== undefined).toBe(true)
	})
}
