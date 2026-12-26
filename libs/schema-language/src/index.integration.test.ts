import { Language, Type } from '@gorchestra/schema'
import type { SchemaDescription, SchemaFactory, SchemaValue } from '@gorchestra/schema'
import { expect, expectTypeOf, it } from 'vitest'

import { language, s } from './index.js'
import { listType } from './types/list.js'
import { objectType } from './types/object.js'
import { tupleType } from './types/tuple.js'

it('wires the concrete catalog with precise nested values, transformations, and min Uses', () => {
	const schema = s.object({
		name: s.string().min(2),
		values: s.list(s.string()).min(1),
		count: s.number(),
		location: s.tuple([s.string(), s.number()] as const).min(2),
	})
	const input = { name: 'Ada', values: ['1'], count: 2, location: ['London', 37] }
	const output = schema.assert(input)

	expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<{
		name: string
		values: string[]
		count: number
		location: [string, number]
	}>()
	expectTypeOf<typeof schema.async>().toEqualTypeOf<false>()
	expect(output).toEqual({ name: 'Ada', values: ['1'], count: 2, location: ['London', 37] })
	expect(output).not.toBe(input)
	expect(output.values).not.toBe(input.values)
	expect(input).toEqual({ name: 'Ada', values: ['1'], count: 2, location: ['London', 37] })
	expect(schema.validate({ name: 'A', values: [], count: Infinity, location: ['X', 'bad'] })).toMatchObject({
		valid: false,
		error: {
			errors: [
				{ path: ['name'], messages: ['must contain 2 or more characters'] },
				{ path: ['values'], messages: ['must contain 1 or more items'] },
				{ path: ['count'], messages: ['is not a number'] },
				{ path: ['location', 1], messages: ['is not a number'] },
			],
		},
	})
})

it('routes the registered codecs and reconstructs concrete catalog recipes', async () => {
	const schema = s
		.object({ name: s.string().min(2, 'Short'), values: s.list(s.number()).min(1, 'Too short') })
		.metadata({ label: 'Profile' })
	const envelope = language.encode(schema.describe(), 'json')
	const restored = language.restore(language.decode(envelope) as SchemaDescription)

	expect(envelope.codec).toBe('json')
	expect(restored.describe()).toEqual(schema.describe())
	expect(await restored.assertAsync({ name: 'Ada', values: [1] })).toEqual({ name: 'Ada', values: [1] })
	expect(await restored.validateAsync({ name: 'A', values: [] })).toMatchObject({
		valid: false,
		error: {
			errors: [
				{ path: ['name'], messages: ['Short'] },
				{ path: ['values'], messages: ['Too short'] },
			],
		},
	})
	const richer = language.encode({ description: schema.describe(), value: { missing: undefined } }, 'devalue')
	const decoded = language.decode(richer) as { description: SchemaDescription; value: { missing: undefined } }
	expect(richer.codec).toBe('devalue')
	expect(Object.hasOwn(decoded.value, 'missing')).toBe(true)
	expect(decoded.value.missing).toBeUndefined()
	expect(language.restore(decoded.description).describe()).toEqual(schema.describe())
})

it('preserves explicit bound capability through Type metadata and nested reconstruction', async () => {
	let calls = 0
	const deferred = Type.from<SchemaFactory<string, [], true>>({
		arguments: [],
		async: true,
		compile: () => (value, ctx) => {
			calls += 1
			return Promise.resolve(
				typeof value === 'string'
					? ctx.valid(value.trim().toUpperCase())
					: ctx.invalid([{ path: [], messages: ['Expected text'] }]),
			)
		},
	})
	const local = Language.from({
		types: {
			deferred,
			object: objectType.metadata({ label: 'Record' }),
			list: listType.metadata({ label: 'Items' }),
			tuple: tupleType.metadata({ label: 'Positions' }),
		},
		codecs: {},
	})
	const factories = local.compile()
	const schema = factories
		.object({
			items: factories.list(factories.tuple([factories.deferred()] as const)).min(1),
		})
		.metadata({ label: 'Complete' })
	const restored = local.restore(schema.describe())
	const input = { items: [[' a ']] }

	expectTypeOf<typeof schema.async>().toEqualTypeOf<true>()
	expect(schema.async).toBe(true)
	expect(restored.async).toBe(true)
	expect(calls).toBe(0)
	expect(restored.describe()).toEqual(schema.describe())
	expect(local.describe().types.list).toMatchObject({ label: 'Items', rules: { min: { label: 'Minimum length' } } })
	const output = await restored.assertAsync(input)
	expect(output).toEqual({ items: [['A']] })
	expect(output).not.toBe(input)
	expect(calls).toBe(1)
	expect(await schema.assertAsync(input)).toEqual(output)
	expect(input).toEqual({ items: [[' a ']] })
})
