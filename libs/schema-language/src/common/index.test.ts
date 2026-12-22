import { Schema, type Infer } from '@gorchestra/schema'
import { expect, expectTypeOf, it } from 'vitest'

import { commonLanguage, commonTypes, s } from '@gorchestra/schema-language'

const profile = s.object({
	name: s.string().min(2, 'Name is too short'),
	tags: s.list(s.string()),
	location: s.box(s.tuple([s.string(), s.number()])),
})

it('publishes the accepted common Type identities with precise inferred factories', () => {
	const minimumString = s.string()
	const tupleSchema = s.tuple([s.string(), s.number()])
	expect(tupleSchema.describe().arguments).toEqual([[{ type: 'string' }, { type: 'number' }]])

	const minimumDescription = minimumString.describe()
	expect(minimumDescription.arguments).toBeUndefined()
	expect(Object.keys(commonTypes)).toEqual(['string', 'number', 'list', 'box', 'tuple', 'object'])
	expect(commonLanguage.types).toBe(commonTypes)
	expect(Object.keys(s)).toEqual(['string', 'number', 'list', 'box', 'tuple', 'object'])
	expectTypeOf<Parameters<typeof minimumString.min>>().toEqualTypeOf<[number, (string | undefined)?]>()
	expectTypeOf<Infer<typeof tupleSchema>>().toEqualTypeOf<[string, number]>()

	const listSchema = s.list(s.string())
	const objectSchema = s.object({ name: s.string(), age: s.number() })
	expectTypeOf<Infer<typeof listSchema>>().toEqualTypeOf<string[]>()
	expectTypeOf<Infer<typeof listSchema>>().not.toEqualTypeOf<readonly string[]>()
	expectTypeOf<Parameters<typeof s.list>>().toEqualTypeOf<[element: Schema<unknown>]>()
	expectTypeOf<Infer<typeof objectSchema>>().toEqualTypeOf<{ name: string; age: number }>()
	expectTypeOf<Infer<typeof objectSchema>>().not.toEqualTypeOf<{ readonly name: string; readonly age: number }>()
	expect(listSchema).toBeInstanceOf(Schema)
	expect(objectSchema).toBeInstanceOf(Schema)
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

it('round-trips common language definitions, metadata, and repeated min applications through exact JSON restore', () => {
	const schema = s
		.object({
			name: s.string().metadata({ label: 'Person name' }).min(2, 'Short').min(4, 'Too short'),
			tags: s.list(s.string()).min(1),
			pair: s.tuple([s.string(), s.number()]).min(2),
		})
		.metadata({ label: 'Profile', description: 'A reusable nested value' })
	const catalogDescription = commonLanguage.describe()
	const serializedCatalog = JSON.parse(JSON.stringify(catalogDescription)) as typeof catalogDescription
	expect(serializedCatalog).toEqual(catalogDescription)
	expect(Object.keys(serializedCatalog.types)).toEqual(['string', 'number', 'list', 'box', 'tuple', 'object'])
	expect(serializedCatalog.types).toEqual(
		Object.fromEntries(Object.entries(commonTypes).map(([name, type]) => [name, type.describe()])),
	)
	const description = schema.describe()
	const json = JSON.stringify(description)
	const restored = commonLanguage.restore(JSON.parse(json) as unknown)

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
	expect(restored.validate({ name: 'Alice', tags: ['x'], pair: ['x', 1] })).toEqual({
		valid: true,
		value: { name: 'Alice', tags: ['x'], pair: ['x', 1] },
	})
	expect(restored.validate({ name: 'A', tags: ['x'], pair: ['x', 1] })).toEqual({
		valid: false,
		errors: [{ path: ['name'], messages: ['Short', 'Too short'] }],
	})
	expect(restored.validate({ name: 'Alice', tags: [], pair: ['x', 1] })).toEqual({
		valid: false,
		errors: [{ path: ['tags'], messages: ['Too short'] }],
	})
	expect(restored.validate({ name: 'Alice', tags: ['x'], pair: ['x'] })).toEqual({
		valid: false,
		errors: [{ path: ['pair'], messages: ['Must be a tuple of exactly 2 elements'] }],
	})
	expect(() => commonLanguage.restore({ type: 'unknown' })).toThrow()
})

it('composes a public Schema from @gorchestra/schema with common factories', () => {
	const packageSchema = new Schema<{ readonly code: string }>(({ value }) =>
		value !== null && typeof value === 'object' && 'code' in value && typeof value.code === 'string'
			? true
			: 'Must have a code',
	)
	const wrapped = s.box(packageSchema)
	const value = { value: { code: 'shared' } }

	expect(wrapped.validate(value)).toEqual({ valid: true, value })
})
