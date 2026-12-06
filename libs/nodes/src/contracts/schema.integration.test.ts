import { v } from 'valleyed'
import { describe, expect, it } from 'vitest'

import { Node, Registry } from '@gorchestra/nodes'

import { nodeDefinition } from '../node'
import { sequence, validation, success, declaredInput } from '../registry/sequence-fixture'

describe('native contract schema qualification', () => {
	it('uses direct false/true schemas without Valleyed export conversion or truthiness defaults', async () => {
		const registry = new Registry({ backends: [] })
		for (const input of [false, true, {}, { type: 'string' }]) {
			const result = success(await registry.resolve({ ...sequence(), input, output: false }))
			const retained = nodeDefinition(result.node)
			const compiledInput = declaredInput(result.node)
			expect(compiledInput.schema).toEqual(input)
			expect(compiledInput.validate(undefined)).toBe(
				input !== false && !(typeof input === 'object' && 'type' in input),
			)
			expect(retained.publicOutput.schema).toBe(false)
			expect(retained.publicOutput.validate(true)).toBe(false)
		}
	})

	it('compiles self-contained recursive schemas, defaults, formats and noncoercing allErrors', async () => {
		const registry = new Registry({ backends: [] })
		const input = {
			type: 'object',
			$defs: { Tree: { type: 'object', properties: { next: { $ref: '#/$defs/Tree' } } } },
			properties: {
				tree: { $ref: '#/$defs/Tree' },
				email: { type: 'string', format: 'email' },
				score: { type: 'number', default: 0 },
			},
			required: ['email', 'score'],
			additionalProperties: false,
		}
		const compiledInput = declaredInput(success(await registry.resolve({ ...sequence(), input })).node)
		const value = { tree: { next: {} }, email: 'a@example.test' }
		expect(compiledInput.validate(value)).toBe(true)
		expect(value).toEqual({ tree: { next: {} }, email: 'a@example.test', score: 0 })
		const invalid = { email: false, score: '0', extra: true }
		expect(compiledInput.validate(invalid)).toBe(false)
		expect(compiledInput.validate.errors).toHaveLength(3)
		expect(invalid).toEqual({ email: false, score: '0', extra: true })
	})

	it('rejects external/missing refs, strict keywords/formats/default locations and async schemas at owning boundary', async () => {
		const registry = new Registry({ backends: [] })
		for (const schema of [
			{ $ref: 'https://schema.invalid/external' },
			{ $ref: '#/$defs/Missing' },
			{ type: 'string', format: 'unknown' },
			{ type: 'string', minLenght: 1 },
			{ minLength: 1 },
			{ type: 'string', default: 'root' },
			{ $async: true, type: 'string' },
			{ type: 'string', formatMinimum: 'a' },
			{ type: 42 },
		]) {
			const messages = validation(await registry.resolve({ ...sequence(), input: schema }))
			expect(messages).toHaveLength(1)
			expect(messages[0]!.path).toBe('input')
			expect(messages[0]!.message.length).toBeGreaterThan(0)
		}
	})

	it('accepts dialect declarations and embedded absolute/relative resources without treating schema data as references', async () => {
		const registry = new Registry({ backends: [] })
		for (const schema of [
			{
				$schema: 'https://json-schema.org/draft/2020-12/schema',
				$id: 'https://schemas.example.test/root',
				$defs: {
					Absolute: { $id: 'https://schemas.example.test/absolute', type: 'string' },
					Relative: { $id: 'relative', type: 'string' },
				},
				allOf: [{ $ref: 'https://schemas.example.test/absolute' }, { $ref: 'relative' }],
			},
			{
				$schema: 'https://json-schema.org/draft/2020-12/schema',
				$defs: { Text: { $dynamicAnchor: 'text', type: 'string' } },
				$ref: '#text',
			},
			{
				type: 'string',
				examples: [{ $ref: 'https://json-schema.org/draft/2020-12/schema', $id: 1, pattern: '[' }],
			},
			{
				type: 'object',
				properties: {
					value: {
						type: 'object',
						default: { $ref: 'https://json-schema.org/draft/2020-12/meta/core', $anchor: 1 },
					},
				},
			},
		]) {
			const resolved = success(
				await registry.resolve({
					...sequence(),
					input: schema,
					output: schema,
					definitions: { Valid: { ...sequence(), input: schema, output: schema } },
				}),
			)
			const contract = declaredInput(resolved.node)
			expect(contract.validate(schema.type === 'object' ? {} : 'text')).toBe(true)
			expect(resolved.ast).toEqual({
				...sequence(),
				input: schema,
				output: schema,
				definitions: { Valid: { ...sequence(), input: schema, output: schema } },
			})
		}
	})

	it('retains unreferenced ref-only and malformed metadata objects as annotation and default data', async () => {
		for (const target of [
			{ $ref: 'https://json-schema.org/draft/2020-12/meta/validation#/$defs/stringArray' },
			{ $ref: 'https://json-schema.org/draft/2020-12/meta/validation#/$defs/nonNegativeInteger' },
			{ $id: 1, type: 'string' },
			{ $schema: 1, type: 'string' },
		]) {
			const schema = {
				type: 'object',
				examples: [target],
				properties: { value: { type: 'object', default: target } },
			}
			const resolved = success(
				await new Registry({ backends: [] }).resolve({
					...sequence(),
					input: schema,
					output: schema,
					definitions: { Valid: { ...sequence(), input: schema, output: schema } },
				}),
			)
			const value = {}
			expect(declaredInput(resolved.node).validate(value)).toBe(true)
			expect(value).toEqual({ value: target })
			expect(resolved.ast).toEqual({
				...sequence(),
				input: schema,
				output: schema,
				definitions: { Valid: { ...sequence(), input: schema, output: schema } },
			})
		}
	})

	it('accepts cyclic local pointers within actual schema locations', async () => {
		const schema = {
			$ref: '#/$defs/Tree',
			$defs: { Tree: { type: 'object', properties: { next: { $ref: '#/$defs/Tree' } } } },
		}
		const resolved = success(await new Registry({ backends: [] }).resolve({ ...sequence(), input: schema }))
		expect(declaredInput(resolved.node).validate({ next: { next: {} } })).toBe(true)
		expect(resolved.ast).toEqual({ ...sequence(), input: schema })
	})

	it('accepts native-supported unused boolean definitions with unencodable member names', async () => {
		const schema = { $defs: { '\ud800': true }, type: 'string' }
		const ast = {
			...sequence(),
			input: schema,
			output: schema,
			definitions: { Valid: { ...sequence(), input: schema, output: schema } },
		}
		const resolved = success(await new Registry({ backends: [] }).resolve(ast))
		expect(declaredInput(resolved.node).validate('text')).toBe(true)
		expect(resolved.ast).toEqual(ast)
		const pipe = v.define<string, string>(() => '', { schema: () => schema })
		for (const construct of [
			() => Node.from({ input: pipe, output: v.string(), run: () => ({ status: 'success', value: '' }) }),
			() => Node.from({ input: v.string(), output: pipe, run: () => ({ status: 'success', value: '' }) }),
			() =>
				Node.from({
					input: v.string(),
					output: v.string(),
					error: pipe,
					run: () => ({ status: 'success', value: '' }),
				}),
			() =>
				Node.from({
					input: v.string(),
					output: v.string(),
					continuation: pipe,
					run: () => ({ status: 'success', value: '' }),
				}),
		])
			expect(construct()).toBeInstanceOf(Node)
	})

	it('rejects compiler-provided meta-schema references at every owning Registry boundary', async () => {
		const registry = new Registry({ backends: [] })
		for (const ref of [
			'https://json-schema.org/draft/2020-12/schema',
			'https://json-schema.org/draft/2020-12/meta/core',
			'https://json-schema.org/draft/2020-12/meta/validation',
			'http://json-schema.org/schema',
			'https://json-schema.org/draft/2020-12/meta/validation#/$defs/stringArray',
		]) {
			const schema = { $ref: ref }
			const messages = validation(
				await registry.resolve({
					...sequence(),
					input: schema,
					output: schema,
					definitions: { Invalid: { ...sequence(), input: schema, output: schema } },
				}),
			)
			expect(messages.map((message) => message.path)).toEqual([
				'input',
				'output',
				'definitions.Invalid.input',
				'definitions.Invalid.output',
			])
			for (const message of messages) expect(message.value).toEqual(schema)
		}
	})

	it('classifies native malformed metadata and regex schemas at every owning Registry boundary', async () => {
		const registry = new Registry({ backends: [] })
		for (const schema of [
			{ $id: 1, type: 'string' },
			{ $id: null, type: 'string' },
			{ $schema: 1, type: 'string' },
			{ $anchor: 1, type: 'string' },
			{ $dynamicAnchor: 1, type: 'string' },
			{ type: 'string', pattern: '[' },
			{ type: 'string', pattern: '\\u{110000}' },
			{ type: 'object', patternProperties: { '[': { type: 'string' } } },
			{ type: 'object', properties: { value: { $id: 1, type: 'string' } } },
		]) {
			const messages = validation(
				await registry.resolve({
					...sequence(),
					input: schema,
					output: schema,
					definitions: { Invalid: { ...sequence(), input: schema, output: schema } },
				}),
			)
			expect(messages.map((message) => message.path)).toEqual([
				'input',
				'output',
				'definitions.Invalid.input',
				'definitions.Invalid.output',
			])
			for (const message of messages) {
				expect(message.value).toEqual(schema)
				expect(message.message.length).toBeGreaterThan(0)
			}
		}
	})
})
