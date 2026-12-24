import { Schema as SchemaInstance } from '@gorchestra/schema'
import { expect, expectTypeOf, it } from 'vitest'

import { s } from '../language/index.js'

const asyncString = SchemaInstance.from<string, true>(
	'asyncString',
	(value) =>
		Promise.resolve(
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		),
	true,
)

it('propagates child capability through composite catalog types', async () => {
	const list = s.list(asyncString)
	const nested = s.list(list)
	const boxed = s.box(asyncString)
	const record = s.object({ label: s.string(), values: s.list(asyncString) })
	const tuple = s.tuple([s.string(), asyncString, s.number()] as const)
	const mixedTuple = s.tuple([s.string(), s.number(), asyncString, s.string()] as const)
	expectTypeOf<typeof list.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof nested.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof boxed.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof record.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof tuple.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof mixedTuple.async>().toEqualTypeOf<true>()

	const nestedInput = [['first', 2], ['second']]
	expect(await nested.validateAsync(nestedInput)).toEqual({
		valid: false,
		errors: [{ path: [0, 1], messages: ['Must be text'] }],
	})
	const boxedInput = { value: 3 }
	expect(await boxed.validateAsync(boxedInput)).toEqual({
		valid: false,
		errors: [{ path: ['value'], messages: ['Must be text'] }],
	})
	const recordInput = { label: 'entry', values: ['ok', 4] }
	expect(await record.validateAsync(recordInput)).toEqual({
		valid: false,
		errors: [{ path: ['values', 1], messages: ['Must be text'] }],
	})
	const tupleInput = ['ok', 4, 2]
	expect(await tuple.validateAsync(tupleInput)).toEqual({
		valid: false,
		errors: [{ path: [1], messages: ['Must be text'] }],
	})
	const mixedInput = ['ok', 'not a number', 3, 7]
	expect(await mixedTuple.validateAsync(mixedInput)).toEqual({
		valid: false,
		errors: [
			{ path: [1], messages: ['Must be a finite number'] },
			{ path: [2], messages: ['Must be text'] },
			{ path: [3], messages: ['Must be a string'] },
		],
	})
})

it('keeps sync composites immediate and conservatively types empty containers', () => {
	const schema = s.object({
		names: s.list(s.string()),
		pair: s.tuple([s.string(), s.number()] as const),
	})
	const emptyRecord = s.object({})
	const emptyTuple = s.tuple([] as const)
	const input = { names: ['one'], pair: ['two', 2] as [string, number] }
	const result = schema.validate(input)

	expectTypeOf<typeof schema.async>().toEqualTypeOf<false>()
	expectTypeOf<typeof emptyRecord.async>().toEqualTypeOf<false>()
	expectTypeOf<typeof emptyTuple.async>().toEqualTypeOf<false>()
	expect(emptyRecord.validate({})).toEqual({ valid: true, value: {} })
	expect(emptyTuple.validate([])).toEqual({ valid: true, value: [] })
	if (result.valid) {
		expect(result.value).not.toBe(input)
		expect(result.value.names).not.toBe(input.names)
		expect(result.value.names).toEqual(['one'])
		expect(result.value.pair).not.toBe(input.pair)
	}
})

it('keeps indeterminate object and tuple capabilities broad while discovering runtime children', async () => {
	const child: SchemaInstance<string, Record<never, never>, boolean> = asyncString
	const fields: Record<string, SchemaInstance<string, Record<never, never>, boolean>> = { value: child }
	const elements: readonly SchemaInstance<string, Record<never, never>, boolean>[] = [child]
	const record = s.object(fields)
	const tuple = s.tuple(elements)
	expectTypeOf<typeof record.async>().toEqualTypeOf<boolean>()
	expectTypeOf<typeof tuple.async>().toEqualTypeOf<boolean>()
	expect(record.async).toBe(true)
	expect(tuple.async).toBe(true)
	expect(await record.validateAsync({ value: 'ok' })).toEqual({ valid: true, value: { value: 'ok' } })
	expect(await tuple.validateAsync(['ok'])).toEqual({ valid: true, value: ['ok'] })
})
