import { Language, Schema } from '@gorchestra/schema'
import type { CompiledSchema, Infer } from '@gorchestra/schema'
import { expect, expectTypeOf, it } from 'vitest'

import { devalueCodec } from '../codecs/devalue.js'
import { jsonCodec } from '../codecs/json.js'
import type { minimumLength } from '../rules/minimum-length.js'
import { objectType } from '../types/object.js'
import { stringType } from '../types/string.js'
import { language, s } from './index.js'

const profile = s.object({
	name: s.string().min(2, 'Name is too short'),
	tags: s.list(s.string()),
	location: s.box(s.tuple([s.string(), s.number()])),
})

it('round-trips actual devalue encodings between server and client Languages', async () => {
	const schema = s.object({ name: s.string(), decision: s.string() })
	const serverLanguage = Language.from({
		types: { string: stringType, object: objectType },
		codecs: { json: jsonCodec, devalue: devalueCodec },
	})
	const clientLanguage = Language.from({
		types: { string: stringType, object: objectType },
		codecs: { json: jsonCodec, devalue: devalueCodec },
	})
	const serverEnvelope = serverLanguage.encode(
		{
			description: schema.describe(),
			value: { decision: undefined, fields: [undefined, null] },
		},
		'devalue',
	)
	const decoded = clientLanguage.decode(JSON.parse(JSON.stringify(serverEnvelope))) as {
		description: unknown
		value: { decision: undefined; fields: [undefined, null] }
	}
	const restored = clientLanguage.restore(decoded.description)

	expect(Object.hasOwn(decoded.value, 'decision')).toBe(true)
	expect(decoded.value.fields).toEqual([undefined, null])
	await expect(restored.validateAsync({ name: 'Ada', decision: 'review' })).resolves.toEqual({
		valid: true,
		value: { name: 'Ada', decision: 'review' },
	})
})

it('uses JSON for JSON-safe values and reports its root undefined limitation', () => {
	const value = { name: 'Ada', tags: ['schema'], decision: null }
	const encoded = language.encode(value, 'json')
	expect(encoded.codec).toBe('json')
	expect(JSON.parse(encoded.value)).toEqual(value)
	expect(language.decode(JSON.parse(JSON.stringify(encoded)) as unknown)).toEqual(value)
	expect(() => language.encode(undefined, 'json')).toThrow(TypeError)
	const ordinaryJsonSemantics = jsonCodec.decode(jsonCodec.encode({ decision: undefined })) as Record<string, unknown>
	expect(Object.hasOwn(ordinaryJsonSemantics, 'decision')).toBe(false)
})

it('transports explicit undefined Schema arguments and sparse data with the actual devalue codec', async () => {
	const schema = s.string().min(2, undefined).min(4, 'Too short')
	const encoded = language.encode(schema.describe(), 'devalue')
	const restored = language.restore(language.decode(JSON.parse(JSON.stringify(encoded))))
	expect(restored.describe()).toEqual(schema.describe())
	expect(restored.describe().rules?.[0]?.arguments).toHaveLength(2)
	await expect(restored.validateAsync('abc')).resolves.toEqual({
		valid: false,
		errors: [{ path: [], messages: ['Too short'] }],
	})
	const sparse = new Array<unknown>(3)
	sparse[1] = undefined
	sparse[2] = null
	const decoded = language.decode(language.encode(sparse, 'devalue')) as unknown[]
	expect(decoded).toHaveLength(3)
	expect(Object.hasOwn(decoded, 0)).toBe(false)
	expect(Object.hasOwn(decoded, 1)).toBe(true)
	expect(decoded[1]).toBeUndefined()
	expect(decoded[2]).toBeNull()
	expect(() => language.encode(() => undefined, 'devalue')).toThrow()
	expect(() => language.decode({ codec: 'devalue', value: 'not an encoding' })).toThrow()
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
	const minimumNumberList: CompiledSchema<Schema<number[], { min: typeof minimumLength }>> = s.list(s.number()).min(2)
	const nestedMinimumNumberList = s.object({ values: minimumNumberList })
	expectTypeOf<Infer<typeof listSchema>>().toEqualTypeOf<string[]>()
	expectTypeOf<Infer<typeof listSchema>>().not.toEqualTypeOf<readonly string[]>()
	expectTypeOf<Infer<typeof minimumNumberList>>().toEqualTypeOf<number[]>()
	expectTypeOf<Infer<typeof minimumNumberList>>().not.toEqualTypeOf<readonly number[]>()
	expectTypeOf<Parameters<typeof s.list>>().toEqualTypeOf<[element: Schema<unknown, unknown, boolean>]>()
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

it('preserves child output types through public nested generic factories', () => {
	const numeric = Schema.from<number>('number', (value) =>
		typeof value === 'number' || (typeof value === 'string' && Number.isFinite(Number(value)))
			? { valid: true, value: Number(value) }
			: { valid: false, errors: [{ path: [], messages: ['Must be numeric'] }] },
	)
	const tuple = s.tuple([numeric, s.string()] as const)
	const nested = s.object({ value: s.box(tuple), values: s.list(numeric) })

	expect(nested).toBeInstanceOf(Schema)
	expectTypeOf<Infer<typeof tuple>>().toEqualTypeOf<[number, string]>()
	expectTypeOf<Infer<typeof nested>>().toEqualTypeOf<{ value: { value: [number, string] }; values: number[] }>()
	// @ts-expect-error The Schema output is number, even if its runtime candidate is a string.
	const invalidOutput: Schema<number> = Schema.from<number>('number', () => ({ valid: true, value: 'not a number' }))
	void invalidOutput
})

it('propagates transformed child values through nested object, list, tuple, and box Types', () => {
	const trimmed = Schema.from<string>('string', (value) =>
		typeof value === 'string'
			? { valid: true, value: value.trim() }
			: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
	)
	const numeric = Schema.from<number>('number', (value) => {
		if (typeof value === 'number' && Number.isFinite(value)) return { valid: true, value }
		if (typeof value === 'string' && Number.isFinite(Number(value))) return { valid: true, value: Number(value) }
		return { valid: false, errors: [{ path: [], messages: ['Must be numeric'] }] }
	})
	const optional = Schema.from<string | undefined>('optionalString', (value) =>
		value === undefined || typeof value === 'string'
			? { valid: true, value }
			: { valid: false, errors: [{ path: [], messages: ['Must be text or undefined'] }] },
	)
	const schema = s.box(
		s.object({
			name: trimmed,
			tags: s.list(trimmed),
			location: s.tuple([trimmed, numeric]),
			count: numeric,
			optional,
			present: optional,
			nil: Schema.from<null>('null', (value) =>
				value === null
					? { valid: true, value }
					: { valid: false, errors: [{ path: [], messages: ['Must be null'] }] },
			),
		}),
	)
	const metadata = Symbol('metadata')
	const valueRecord = Object.assign(
		Object.create({ inherited: 'inherited value' }) as {
			name: string
			tags: string[]
			location: [string, string]
			count: string
			present: undefined
			nil: null
			extra: string
		},
		{
			name: ' Ada ',
			tags: [' logic ', 'math'],
			location: [' London ', '37'] as [string, string],
			count: '4',
			present: undefined,
			nil: null,
			extra: 'preserved',
		},
	)
	Object.defineProperty(valueRecord, 'hidden', { value: 'hidden value', enumerable: false })
	Object.defineProperty(valueRecord, metadata, { value: 'symbol value', enumerable: false })
	const value = { value: valueRecord }
	Object.defineProperty(value, 'boxHidden', { value: 'box hidden value', enumerable: false })
	const before = structuredClone(value)
	const result = schema.validate(value)
	if (!result.valid) throw new Error('Expected transformed nested values')

	expect(result).toEqual({
		valid: true,
		value: {
			value: {
				name: 'Ada',
				tags: ['logic', 'math'],
				location: ['London', 37],
				count: 4,
				present: undefined,
				nil: null,
				extra: 'preserved',
			},
		},
	})
	const successful = result
	expect(successful.value).not.toBe(value)
	expect(successful.value.value).not.toBe(value.value)
	expect(Object.hasOwn(successful.value.value, 'hidden')).toBe(true)
	expect(Reflect.get(successful.value.value, 'hidden')).toBe('hidden value')
	expect(Reflect.get(successful.value.value, metadata)).toBe('symbol value')
	expect(Reflect.get(successful.value.value, 'inherited')).toBe('inherited value')
	expect(Reflect.get(successful.value.value, 'inherited')).toBe(Reflect.get(value.value, 'inherited'))
	expect(Reflect.get(successful.value, 'boxHidden')).toBe('box hidden value')
	expect(value).toEqual(before)
	expect(Object.hasOwn(successful.value.value, 'optional')).toBe(true)
	expect(successful.value.value.optional).toBeUndefined()
})

it('uses each object accessor value only once when composing transformed fields', () => {
	let reads = 0
	const submitted = {
		get name() {
			reads += 1
			return reads === 1 ? ' Ada ' : 'changed on repeat'
		},
		count: '37',
	}
	const name = Schema.from<string>('string', (value) =>
		typeof value === 'string'
			? { valid: true, value: value.trim() }
			: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
	)
	const count = Schema.from<number>('number', (value) =>
		typeof value === 'string' && Number.isFinite(Number(value))
			? { valid: true, value: Number(value) }
			: { valid: false, errors: [{ path: [], messages: ['Must be numeric'] }] },
	)
	const result = s.object({ name, count }).validate(submitted)

	expect(result).toEqual({ valid: true, value: { name: 'Ada', count: 37 } })
	expect(reads).toBe(1)
	if (!result.valid) throw new Error('Expected transformed object')
	expect(Object.getOwnPropertyDescriptor(result.value, 'name')).toMatchObject({ value: 'Ada' })
	expect(Object.getOwnPropertyDescriptor(submitted, 'name')?.get !== undefined).toBe(true)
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
	Object.defineProperty(submitted, '1', { value: ' second ', writable: true, enumerable: true, configurable: true })
	Object.defineProperty(submitted, 'label', { value: 'custom', enumerable: false })
	Object.defineProperty(submitted, metadata, { value: 'symbol', enumerable: false })
	Object.freeze(submitted)
	const text = Schema.from<string>('string', (value) =>
		typeof value === 'string'
			? { valid: true, value: value.trim() }
			: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
	)
	const result = s.list(text).validate(submitted)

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

it('preserves array descriptors and validates indexed getters once when composing tuple outputs', () => {
	let reads = 0
	const submitted: unknown[] = []
	Object.defineProperty(submitted, '0', {
		get: () => ((reads += 1) === 1 ? ' first ' : 'changed on repeat'),
		enumerable: true,
		configurable: true,
	})
	Object.defineProperty(submitted, '1', { value: ' second ', writable: true, enumerable: true, configurable: true })
	Object.defineProperty(submitted, 'extra', { value: 'retained', enumerable: false })
	Object.freeze(submitted)
	const text = Schema.from<string>('string', (value) =>
		typeof value === 'string'
			? { valid: true, value: value.trim() }
			: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
	)
	const result = s.tuple([text, text] as const).validate(submitted)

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

it('validates a sparse tuple as undefined and materializes a dense position', () => {
	const optional = Schema.from<string | undefined>('optionalString', (value) =>
		typeof value === 'string' || value === undefined
			? { valid: true, value }
			: { valid: false, errors: [{ path: [], messages: ['Must be text or undefined'] }] },
	)
	const text = Schema.from<string>('string', (value) =>
		typeof value === 'string'
			? { valid: true, value: value.trim() }
			: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
	)
	const submitted: unknown[] = []
	submitted[1] = ' value '
	const result = s.tuple([optional, text] as const).validate(submitted)

	expect(result).toEqual({ valid: true, value: [undefined, 'value'] })
	if (result.valid) {
		expect(0 in result.value).toBe(true)
		expect(result.value).not.toBe(submitted)
	}
})

it('validates sparse list positions as undefined and materializes dense outputs', () => {
	const element = Schema.from<number | undefined>('optionalNumber', (value) =>
		typeof value === 'string' && Number.isFinite(Number(value))
			? { valid: true, value: Number(value) }
			: value === undefined
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be numeric'] }] },
	)
	const sparse: unknown[] = []
	sparse[1] = '5'
	const result = s.list(element).validate(sparse)

	expect(result).toEqual({ valid: true, value: [undefined, 5] })
	if (result.valid) {
		expect(Object.hasOwn(result.value, 0)).toBe(true)
		expect(result.value).not.toBe(sparse)
	}
})

it('collects failures from every nested child without shifting indexes or returning partial output', () => {
	const trim = Schema.from<string>('string', (value) =>
		typeof value === 'string'
			? { valid: true, value: value.trim() }
			: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
	)
	const schema = s.object({
		items: s.list(
			s.box(
				s.tuple([
					trim,
					Schema.from<number>('number', (value) =>
						typeof value === 'number'
							? { valid: true, value }
							: { valid: false, errors: [{ path: [], messages: ['Must be numeric'] }] },
					),
				] as const),
			),
		),
	})
	const submitted = { items: [{ value: [' keep ', false] }, { value: [false, 'bad'] }] }
	const before = structuredClone(submitted)

	expect(schema.validate(submitted)).toEqual({
		valid: false,
		errors: [
			{ path: ['items', 0, 'value', 1], messages: ['Must be numeric'] },
			{ path: ['items', 1, 'value', 0], messages: ['Must be text'] },
			{ path: ['items', 1, 'value', 1], messages: ['Must be numeric'] },
		],
	})
	expect(submitted).toEqual(before)
})

it('composes a successful free-reference-to-pin fixture without resolving a Node', () => {
	type FreeReference = { source: string; package: string; node: string; selector: string }
	type PinnedReference = { source: string; package: string; node: string; version: string }
	const pin = Schema.from<PinnedReference>('pinnedReference', (value) => {
		if (typeof value === 'object' && value !== null && 'selector' in value && typeof value.selector === 'string') {
			const reference = value as FreeReference
			return {
				valid: true,
				value: { source: reference.source, package: reference.package, node: reference.node, version: 'v1' },
			}
		}
		return { valid: false, errors: [{ path: [], messages: ['Expected a free reference'] }] }
	})
	const schema = s.object({ node: pin })
	const submitted = { node: { source: 'tools', package: 'text', node: 'classify', selector: 'stable' } }

	const result = schema.validate(submitted)

	expect(result).toEqual({
		valid: true,
		value: {
			node: { source: 'tools', package: 'text', node: 'classify', version: 'v1' },
		},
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
	if (result.valid) {
		expect(result.value).not.toBe(value)
		expect(result.value.tags).not.toBe(value.tags)
		expect(result.value.location).not.toBe(value.location)
		expect(result.value.location.value).not.toBe(value.location.value)
	}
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
	const restoredValue = { name: 'Alice', tags: ['x'], pair: ['x', 1] as [string, number] }
	expect(await restored.validateAsync(restoredValue)).toEqual({
		valid: true,
		value: {
			name: 'Alice',
			tags: ['x'],
			pair: ['x', 1],
		},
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

it('propagates child capability and transformed outputs through the merged common language', () => {
	const asyncText = Schema.from<string, true>(
		'asyncText',
		(value) =>
			Promise.resolve(
				typeof value === 'string'
					? { valid: true, value: value.trim().toUpperCase() }
					: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
			),
		true,
	)
	const schema = s.object({
		boxed: s.box(asyncText),
		values: s.list(asyncText),
		pair: s.tuple([s.string(), asyncText] as const),
	})
	const input = { boxed: { value: ' a ' }, values: [' b '], pair: [' c ', ' d '] }
	expectTypeOf<typeof schema.async>().toEqualTypeOf<true>()
	expect(() => {
		// @ts-expect-error Async children make synchronous validation unavailable.
		schema.validate(input)
	}).toThrow(/asynchronous/i)
	return schema.validateAsync(input).then((result) => {
		expect(result).toEqual({
			valid: true,
			value: { boxed: { value: 'A' }, values: ['B'], pair: [' c ', 'D'] },
		})
		expect(input).toEqual({ boxed: { value: ' a ' }, values: [' b '], pair: [' c ', ' d '] })
	})
})
