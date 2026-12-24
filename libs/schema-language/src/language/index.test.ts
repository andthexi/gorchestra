import { Schema } from '@gorchestra/schema'
import type { Infer, SchemaWithRules } from '@gorchestra/schema'
import { expect, expectTypeOf, it } from 'vitest'

import type { minimumLength } from '../rules/minimum-length.js'
import { language, s } from './index.js'

const profile = s.object({
	name: s.string().min(2, 'Name is too short'),
	tags: s.list(s.string()),
	location: s.box(s.tuple([s.string(), s.number()])),
})

it('uses the inferred factories returned by language.compile with precise common Types', () => {
	const minimumString = s.string()
	const tupleSchema = s.tuple([s.string(), s.number()])
	expect(tupleSchema.describe().arguments).toEqual([[{ type: 'string' }, { type: 'number' }]])
	const preciseList = s.list(s.string())
	const preciseObject = s.object({ code: s.string() })
	const preciseBox = s.box(s.number())
	expectTypeOf<Infer<typeof preciseList>>().toEqualTypeOf<string[]>()
	expectTypeOf<Infer<typeof preciseObject>>().toEqualTypeOf<{ code: string }>()
	expectTypeOf<Infer<typeof preciseBox>>().toEqualTypeOf<{ value: number }>()
	expect(preciseList.validate(['shared'])).toEqual({ valid: true, value: ['shared'] })
	expect(preciseObject.validate({ code: 'shared' })).toEqual({ valid: true, value: { code: 'shared' } })
	expect(preciseBox.validate({ value: 3 })).toEqual({ valid: true, value: { value: 3 } })

	const minimumDescription = minimumString.describe()
	expect(minimumDescription.arguments).toBeUndefined()
	expectTypeOf<Parameters<typeof minimumString.min>>().toEqualTypeOf<[number, (string | undefined)?]>()
	expectTypeOf<Infer<typeof tupleSchema>>().toEqualTypeOf<[string, number]>()

	const listSchema = s.list(s.string())
	const objectSchema = s.object({ name: s.string(), age: s.number() })
	const minimumNumberList: SchemaWithRules<Schema<number[]>, { min: typeof minimumLength }> = s
		.list(s.number())
		.min(2)
	const nestedMinimumNumberList = s.object({ values: minimumNumberList })
	expectTypeOf<Infer<typeof listSchema>>().toEqualTypeOf<string[]>()
	expectTypeOf<Infer<typeof listSchema>>().not.toEqualTypeOf<readonly string[]>()
	expectTypeOf<Infer<typeof minimumNumberList>>().toEqualTypeOf<number[]>()
	expectTypeOf<Infer<typeof minimumNumberList>>().not.toEqualTypeOf<readonly number[]>()
	expectTypeOf<Parameters<typeof s.list>>().toEqualTypeOf<[element: Schema<unknown, Record<never, never>, boolean>]>()
	expectTypeOf<Infer<typeof objectSchema>>().toEqualTypeOf<{ name: string; age: number }>()
	expectTypeOf<Infer<typeof objectSchema>>().not.toEqualTypeOf<{ readonly name: string; readonly age: number }>()
	expect(listSchema).toBeInstanceOf(Schema)
	expect(objectSchema).toBeInstanceOf(Schema)
	expect(minimumNumberList).toBeInstanceOf(Schema)
	expect(nestedMinimumNumberList.validate({ values: [1] })).toEqual({
		valid: false,
		errors: [{ path: ['values'], messages: ['Too short'] }],
	})
})

it('validates nested object, list, tuple, and box values without mutating submitted data', () => {
	const value = {
		name: 'Ada',
		tags: ['math', 'logic'],
		location: { value: ['London', 37] as [string, number] },
	}
	const before = structuredClone(value)
	const result = profile.validate(value)

	expect(result).toEqual({ valid: true, value })
	if (result.valid) expect(result.value).toBe(value)
	expect(value).toEqual(before)

	const invalid = {
		name: 'A',
		tags: ['math'],
		location: { value: ['London', '37'] },
	}
	const invalidBefore = structuredClone(invalid)
	expect(profile.validate(invalid)).toEqual({
		valid: false,
		errors: [
			{ path: ['name'], messages: ['Name is too short'] },
			{ path: ['location', 'value', 1], messages: ['Must be a finite number'] },
		],
	})
	expect(invalid).toEqual(invalidBefore)
})

it('round-trips common language definitions, metadata, and repeated min applications through exact JSON restore', async () => {
	const schema = s
		.object({
			name: s.string().min(2, 'Short').min(4, 'Too short').metadata({ label: 'Person name' }),
			tags: s.list(s.string()).min(1),
			pair: s.tuple([s.string(), s.number()]).min(2),
		})
		.metadata({ label: 'Profile', description: 'A reusable nested value' })
	const description = schema.describe()
	const json = JSON.stringify(description)
	const restored = language.restore(JSON.parse(json) as unknown)

	expect(JSON.parse(json)).toEqual({
		type: 'object',
		arguments: [
			{
				name: {
					type: 'string',
					label: 'Person name',
					rules: [
						{ type: 'min', arguments: [2, 'Short'] },
						{ type: 'min', arguments: [4, 'Too short'] },
					],
				},
				tags: { type: 'list', arguments: [{ type: 'string' }], rules: [{ type: 'min', arguments: [1] }] },
				pair: {
					type: 'tuple',
					arguments: [[{ type: 'string' }, { type: 'number' }]],
					rules: [{ type: 'min', arguments: [2] }],
				},
			},
		],
		description: 'A reusable nested value',
		label: 'Profile',
	})
	expect(restored.describe()).toEqual(description)
	expect(await restored.validateAsync({ name: 'Alice', tags: ['x'], pair: ['x', 1] })).toEqual({
		valid: true,
		value: { name: 'Alice', tags: ['x'], pair: ['x', 1] },
	})
	expect(await restored.validateAsync({ name: 'A', tags: ['x'], pair: ['x', 1] })).toEqual({
		valid: false,
		errors: [{ path: ['name'], messages: ['Short', 'Too short'] }],
	})
	expect(await restored.validateAsync({ name: 'Alice', tags: [], pair: ['x', 1] })).toEqual({
		valid: false,
		errors: [{ path: ['tags'], messages: ['Too short'] }],
	})
	expect(await restored.validateAsync({ name: 'Alice', tags: ['x'], pair: ['x'] })).toEqual({
		valid: false,
		errors: [{ path: ['pair'], messages: ['Must be a tuple of exactly 2 elements'] }],
	})
	expect(() => language.restore({ type: 'unknown' })).toThrow()
})

it('composes a public Schema from @gorchestra/schema with language factories', () => {
	const packageSchema = Schema.from<{ readonly code: string }>('packageSchema', (value) => {
		const candidate = value as { readonly code?: unknown } | null
		return candidate !== null && typeof candidate === 'object' && typeof candidate.code === 'string'
			? { valid: true, value: candidate as { readonly code: string } }
			: { valid: false, errors: [{ path: [], messages: ['Must have a code'] }] }
	})
	const wrapped = s.box(packageSchema)
	const value = { value: { code: 'shared' } }

	expect(wrapped.validate(value)).toEqual({ valid: true, value })
})
