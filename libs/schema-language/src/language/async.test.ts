import { Schema as SchemaInstance } from '@gorchestra/schema'
import { expect, it } from 'vitest'

import { language, s } from './index.js'

const asyncText = SchemaInstance.from<string, true>(
	'asyncText',
	(value) =>
		Promise.resolve(
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		),
	true,
)

it('validates nested async composites created from catalog language factories', async () => {
	const schema = s.object({
		tags: s.list(s.list(asyncText)),
		location: s.box(s.tuple([s.string(), asyncText, s.number()] as const)),
	})

	expect(schema.async).toBe(true)
	expect(await schema.validateAsync({ tags: [['ok', 2]], location: { value: ['x', 1, 2] } })).toEqual({
		valid: false,
		errors: [
			{ path: ['tags', 0, 1], messages: ['Must be text'] },
			{ path: ['location', 'value', 1], messages: ['Must be text'] },
		],
	})
})

it('copies async composite containers and propagates successful child outputs', async () => {
	const asyncText = SchemaInstance.from<string, true>(
		'asyncText',
		async (value) => {
			await Promise.resolve()
			return typeof value === 'string'
				? { valid: true, value: value.trim().toUpperCase() }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] }
		},
		true,
	)
	const schema = s.object({
		boxed: s.box(asyncText),
		values: s.list(asyncText),
		pair: s.tuple([asyncText] as const),
	})
	const input = { boxed: { value: ' a ' }, values: [' b '], pair: [' c '] as [string] }
	const result = await schema.validateAsync(input)

	expect(result).toEqual({
		valid: true,
		value: { boxed: { value: 'A' }, values: ['B'], pair: ['C'] },
	})
	if (result.valid) {
		expect(result.value).not.toBe(input)
		expect(result.value.boxed).not.toBe(input.boxed)
		expect(result.value.values).not.toBe(input.values)
		expect(result.value.pair).not.toBe(input.pair)
	}
	expect(input).toEqual({ boxed: { value: ' a ' }, values: [' b '], pair: [' c '] })
})

it('leaves all-sync composed validators immediate and returns copies of nested containers', () => {
	const schema = s.object({ entries: s.list(s.string()) })
	const value = { entries: ['a', 'b'] }

	expect(schema.async).toBe(false)
	const result = schema.validate(value)
	expect(result).toEqual({ valid: true, value: { entries: ['a', 'b'] } })
	if (result.valid) {
		expect(result.value).not.toBe(value)
		expect(result.value.entries).not.toBe(value.entries)
	}
})

it('aggregates restored child schemas and metadata while preserving validation paths', async () => {
	const schema = s.object({
		tags: s.list(s.list(s.string())),
		location: s.box(s.tuple([s.string(), s.string(), s.number()] as const)),
	})
	const restored = language.restore(JSON.parse(JSON.stringify(schema.describe())) as unknown)
	const value = { tags: [['ok', 'also']], location: { value: ['x', 'y', 2] as [string, string, number] } }

	expect(schema.async).toBe(false)
	expect(restored.async).toBe(false)
	expect(restored.describe()).toEqual(schema.describe())
	const restoredResult = await restored.validateAsync(value)
	expect(restoredResult).toEqual({
		valid: true,
		value: { tags: [['ok', 'also']], location: { value: ['x', 'y', 2] } },
	})
})
