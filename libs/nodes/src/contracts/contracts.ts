import Ajv2020, { type AnySchema, type ValidateFunction } from 'ajv/dist/2020.js'
import MissingRefError from 'ajv/dist/compile/ref_error.js'
import addFormats from 'ajv-formats'
import { v, type Pipe } from 'valleyed'

import type { JSONValue } from '../json'
import { validateSchemaReferences } from './schema-validation'

export type NodeContract<T extends JSONValue> = Pipe<T, T>

export type CompiledContract<T extends JSONValue> = {
	schema: AnySchema
	validate: ValidateFunction<T>
}

export class SchemaCompilationError extends Error {}

export function compileSchema<T extends JSONValue>(schema: AnySchema): CompiledContract<T> {
	const ajv = new Ajv2020({
		strict: true,
		allErrors: true,
		removeAdditional: false,
		validateFormats: true,
		useDefaults: true,
		coerceTypes: false,
		code: {
			regExp: Object.assign(
				(pattern: string, flags: string) => {
					try {
						return new RegExp(pattern, flags)
					} catch (cause) {
						if (!(cause instanceof SyntaxError)) throw cause
						throw new SchemaCompilationError(cause.message, { cause })
					}
				},
				{ code: 'new RegExp' },
			),
		},
	})
	addFormats(ajv, { keywords: false })
	const validateSchema = ajv.getSchema('https://json-schema.org/draft/2020-12/schema')
	if (!validateSchema) throw new Error('Draft 2020-12 meta-schema is unavailable')
	try {
		if (!validateSchema(schema)) {
			throw new SchemaCompilationError(`schema is invalid: ${ajv.errorsText(validateSchema.errors)}`)
		}
		validateSchemaReferences(ajv, schema)
		const validate = ajv.compile<T>(schema)
		if ('$async' in validate) throw new SchemaCompilationError('Asynchronous schemas are not supported')
		return { schema, validate }
	} catch (cause) {
		if (cause instanceof SchemaCompilationError) throw cause
		if (cause instanceof MissingRefError || (cause instanceof Error && cause.constructor === Error)) {
			throw new SchemaCompilationError(cause.message, { cause })
		}
		throw cause
	}
}

export function compileContract<T extends JSONValue>(contract: unknown): CompiledContract<T> {
	const parsed = v.validate(
		v.custom<Pipe<T, T>>((value) => {
			if (typeof value !== 'object' || value === null) {
				return false
			}
			const standard: unknown = Reflect.get(value, '~standard')
			return (
				['context', 'schema', 'pipe', 'compile'].every(
					(member) => typeof Reflect.get(value, member) === 'function',
				) &&
				typeof standard === 'object' &&
				standard !== null &&
				Reflect.get(standard, 'version') === 1 &&
				typeof Reflect.get(standard, 'vendor') === 'string' &&
				typeof Reflect.get(standard, 'validate') === 'function'
			)
		}, 'Invalid Node contract'),
		contract,
	)
	if (!parsed.valid) {
		throw new TypeError('Invalid Node contract')
	}
	try {
		const schema = structuredClone(v.schema(parsed.value))
		return compileSchema<T>(schema)
	} catch (cause) {
		throw new TypeError('Invalid Node contract', { cause })
	}
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('exports Valleyed schemas and compiles strict Draft 2020-12 validators', () => {
		const compiled = compileContract<string>(v.string())
		expect(compiled.schema).toEqual({ type: 'string' })
		expect(compiled.validate('text')).toBe(true)
		expect(compiled.validate(3)).toBe(false)
	})

	it('honors defaults, formats, additional-property policy, and local definitions', () => {
		const contract = v.define<{ email: string; role?: string }, { email: string; role?: string }>(
			() => ({ email: '' }),
			{
				schema: () => ({
					type: 'object',
					$defs: { Address: { type: 'string', format: 'email' } },
					properties: {
						email: { $ref: '#/$defs/Address' },
						role: { type: 'string', default: 'reviewer' },
					},
					required: ['email'],
					additionalProperties: false,
				}),
			},
		)
		const compiled = compileContract<{ email: string; role?: string }>(contract)
		const value = { email: 'reviewer@example.test' }
		expect(compiled.validate(value)).toBe(true)
		expect(value).toEqual({ email: 'reviewer@example.test', role: 'reviewer' })
		expect(compiled.validate({ email: 'not-an-email' })).toBe(false)
		expect(compiled.validate({ email: 'reviewer@example.test', extra: true })).toBe(false)
	})

	it('compiles recursive local definitions and retains a detached exported schema', () => {
		const recursiveSchema = {
			type: 'object',
			$defs: {
				Tree: {
					type: 'object',
					properties: { children: { type: 'array', items: { $ref: '#/$defs/Tree' } } },
				},
			},
			properties: { tree: { $ref: '#/$defs/Tree', type: 'object' } },
		}
		const contract = v.define<JSONValue, JSONValue>(() => ({}), {
			schema: () => recursiveSchema,
		})
		const compiled = compileContract<JSONValue>(contract)
		recursiveSchema.properties.tree.type = 'string'
		expect(compiled.schema).not.toBe(recursiveSchema)
		expect(compiled.validate({ tree: { children: [{ children: [] }] } })).toBe(true)
		expect(compiled.schema).toMatchObject({ properties: { tree: { $ref: '#/$defs/Tree' } } })
	})

	it('preserves explicit null and empty values while applying only missing defaults', () => {
		const compiled = compileSchema<{ value?: string | null }>({
			type: 'object',
			properties: { value: { type: ['string', 'null'], default: 'fallback' } },
		})
		const missing: { value?: string | null } = {}
		const empty = { value: '' }
		const nullValue: { value: string | null } = { value: null }
		expect(compiled.validate(missing)).toBe(true)
		expect(missing.value).toBe('fallback')
		expect(compiled.validate(empty)).toBe(true)
		expect(empty.value).toBe('')
		expect(compiled.validate(nullValue)).toBe(true)
		expect(nullValue.value).toBeNull()
	})

	it('accepts boolean false schemas and rejects strict or unresolved schemas', () => {
		const rejecting = compileSchema<string>(false)
		expect(rejecting.validate('value')).toBe(false)
		const unknownFormat = v.define<string, string>(() => '', {
			schema: () => ({ type: 'string', format: 'unknown-format' }),
		})
		const missingReference = v.define<string, string>(() => '', {
			schema: () => ({ $ref: 'https://schemas.example.invalid/contract.json' }),
		})
		const misspelledKeyword = v.define<string, string>(() => '', {
			schema: () => ({ type: 'string', minLenght: 1 }),
		})
		for (const contract of [unknownFormat, missingReference, misspelledKeyword]) {
			expect(() => compileContract<string>(contract)).toThrow(TypeError)
		}
	})

	it('collects all Ajv errors and does not coerce input types', () => {
		const compiled = compileSchema<{ title: string; score: number }>({
			type: 'object',
			properties: { title: { type: 'string' }, score: { type: 'number' } },
			required: ['title', 'score'],
		})
		const value = { title: 2, score: '3' }
		expect(compiled.validate(value)).toBe(false)
		expect(compiled.validate.errors).toHaveLength(2)
		expect(value).toEqual({ title: 2, score: '3' })
	})

	it('rejects malformed Pipe structures and does not strip rejected additional properties', () => {
		const pipe = v.string()
		for (const member of ['context', 'schema', 'pipe', 'compile', '~standard']) {
			expect(() => compileContract<string>({ ...pipe, [member]: undefined })).toThrow(TypeError)
		}
		for (const standard of [{}, { version: 2, vendor: 'valleyed', validate: () => ({ value: '' }) }]) {
			expect(() => compileContract<string>({ ...pipe, '~standard': standard })).toThrow(TypeError)
		}
		const compiled = compileContract<{ title: string }>(v.object({ title: v.string() }))
		const value = { title: 'Draft', extra: true }
		expect(compiled.validate(value)).toBe(false)
		expect(value).toEqual({ title: 'Draft', extra: true })
	})

	it('does not resolve contract references from another compiler instance', () => {
		compileSchema<string>({ $id: 'https://schemas.example.invalid/address.json', type: 'string' })
		expect(() => compileSchema<string>({ $ref: 'https://schemas.example.invalid/address.json' })).toThrow()
	})

	it('does not execute authoring Pipe transformations', () => {
		let transformations = 0
		const pipe = v.string().pipe((value) => {
			transformations += 1
			return value.trim()
		})
		compileContract<string>(pipe)
		expect(transformations).toBe(0)
	})
}
