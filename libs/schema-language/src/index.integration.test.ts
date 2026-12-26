import { Language, Type } from '@gorchestra/schema'
import type { SchemaDescription, SchemaFactory } from '@gorchestra/schema'
import { expect, expectTypeOf, it } from 'vitest'

import { language, s } from './index.js'
import type { Schema, SchemaValue, SyncSchema, ValidationResult } from './index.js'
import { listType } from './types/list.js'
import { objectType } from './types/object.js'
import { tupleType } from './types/tuple.js'

it('exposes the concrete language and factories without framework runtime exports', async () => {
	const facade = await import('./index.js')
	expect(Object.keys(facade).sort()).toEqual(['language', 's'])
	expect(facade.language).toBe(language)
	expect(facade.s).toBe(s)
})

it('accepts SyncSchema values through the default async-safe Schema view without replacing them', async () => {
	const toSchema = <Value>(schema: SyncSchema<Value>): Schema<Value> => schema
	const text: SyncSchema<string> = s.string().min(2)
	const number: SyncSchema<number> = s.number()
	const asyncText = toSchema(text)
	const asyncNumber = toSchema(number)
	const unspecified: Schema = text

	expectTypeOf<typeof text.async>().toEqualTypeOf<false>()
	expectTypeOf<typeof asyncText.async>().toEqualTypeOf<boolean>()
	expectTypeOf<typeof asyncText.validate>().toEqualTypeOf<never>()
	expectTypeOf<typeof asyncText.assert>().toEqualTypeOf<never>()
	expectTypeOf<typeof asyncText.guarantees>().toEqualTypeOf<never>()
	expectTypeOf<ReturnType<typeof asyncText.validateAsync>>().toEqualTypeOf<Promise<ValidationResult<string>>>()
	expect(asyncText).toBe(text)
	expect(asyncNumber).toBe(number)
	expect(unspecified).toBe(text)
	expect(asyncText.async).toBe(false)
	expect(text.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	expect(await asyncText.validateAsync('Ada')).toEqual({ valid: true, value: 'Ada' })
	expect(await asyncNumber.assertAsync(42)).toBe(42)
	expect(await asyncText.guaranteeAsync(text)).toBe(false)
})

it('accepts async and indeterminate native Schemas while preserving concrete capability inference', async () => {
	const deferred = Type.from<SchemaFactory<string, [], true>>({
		arguments: [],
		async: true,
		compile: () => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
	}).use('deferred')()
	const uncertain = Type.from<SchemaFactory<string, [], boolean>>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	}).use('uncertain')()
	const asyncView: Schema<string> = deferred
	const uncertainView: Schema<string> = uncertain
	const nested = s.object({ values: s.list(deferred) })
	const nestedView: Schema<{ values: string[] }> = nested

	expectTypeOf<typeof deferred.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof uncertain.async>().toEqualTypeOf<boolean>()
	expectTypeOf<typeof nested.async>().toEqualTypeOf<true>()
	expectTypeOf<SchemaValue<typeof nested>>().toEqualTypeOf<{ values: string[] }>()
	expect(asyncView).toBe(deferred)
	expect(uncertainView).toBe(uncertain)
	expect(nestedView).toBe(nested)
	expect(await asyncView.assertAsync(42)).toBe('42')
	expect(await uncertainView.assertAsync(42)).toBe('42')
	expect(await nestedView.assertAsync({ values: [42] })).toEqual({ values: ['42'] })
})

it('wires the concrete catalog with precise nested values, transformations, and min Uses', () => {
	const schema = s.object({
		name: s.string().min(2),
		values: s.list(s.string()).min(1),
		count: s.number(),
		location: s.tuple([s.string(), s.number()] as const).min(2),
	})
	const input = { name: 'Ada', values: ['1'], count: 2, location: ['London', 37] }
	const output = schema.assert(input)
	const syncView: SyncSchema<SchemaValue<typeof schema>> = schema
	const asyncView: Schema<SchemaValue<typeof schema>> = syncView
	expect(syncView).toBe(schema)
	expect(asyncView).toBe(schema)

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
