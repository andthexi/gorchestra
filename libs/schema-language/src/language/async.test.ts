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

it('leaves all-sync composed validators immediate and retains input identity', () => {
	const schema = s.object({ entries: s.list(s.string()) })
	const value = { entries: ['a', 'b'] }

	expect(schema.async).toBe(false)
	const result = schema.validate(value)
	expect(result).toEqual({ valid: true, value })
	if (result.valid) expect(result.value).toBe(value)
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
	expect(await restored.validateAsync(value)).toEqual({ valid: true, value })
})
