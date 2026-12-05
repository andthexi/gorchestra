import { v } from 'valleyed'
import { describe, expect, it } from 'vitest'

import { Node, Registry } from '@gorchestra/nodes'

import { nodeDefinition } from '../node'
import { sequence, validation, success } from '../registry/sequence-fixture'

describe('native contract reference coordinates', () => {
	it.each([
		{
			name: 'ref-only external stringArray',
			target: { $ref: 'https://json-schema.org/draft/2020-12/meta/validation#/$defs/stringArray' },
		},
		{
			name: 'ref-only external nonNegativeInteger',
			target: { $ref: 'https://json-schema.org/draft/2020-12/meta/validation#/$defs/nonNegativeInteger' },
		},
		{ name: 'malformed promoted identifier', target: { $id: 1, type: 'string' } },
		{ name: 'malformed promoted dialect', target: { $schema: 1, type: 'string' } },
	])(
		'rejects annotation target hiding $name before native traversal at all owning boundaries',
		async ({ target }) => {
			const schema = { $ref: '#/examples/0', examples: [target] }
			const messages = validation(
				await new Registry({ backends: [] }).resolve({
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
				expect(message.message).toContain("can't resolve reference #/examples/0")
			}
			const pipe = v.define<string, string>(() => '', { schema: () => schema })
			expect(() =>
				Node.from({ input: pipe, output: v.string(), run: () => ({ status: 'success', value: '' }) }),
			).toThrow('Invalid Node contract')
		},
	)

	it('rejects external refs reached through local pointers without scanning unreferenced annotation data', async () => {
		const registry = new Registry({ backends: [] })
		for (const schema of [
			{
				$ref: '#/examples/0',
				examples: [{ type: 'object', $ref: 'https://json-schema.org/draft/2020-12/schema' }],
			},
			{
				$id: 'https://schemas.example.test/root',
				$defs: {
					Resource: {
						$id: 'local',
						examples: [{ type: 'object', $ref: 'https://json-schema.org/draft/2020-12/meta/core' }],
					},
				},
				$ref: 'local#/examples/0',
			},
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
		}
	})

	it('accepts native eligible aliases, booleans, escaped names, resource pointers and anchors', async () => {
		for (const { schema, value, valid } of [
			{ schema: { $defs: { Value: true }, $ref: '#/$defs/Value' }, value: 'text', valid: true },
			{ schema: { $defs: { Value: false }, $ref: '#/$defs/Value' }, value: 'text', valid: false },
			{
				schema: { $defs: { Alias: { $ref: '#/$defs/Text' }, Text: { type: 'string' } }, $ref: '#/$defs/Alias' },
				value: 'text',
				valid: true,
			},
			{
				schema: {
					$schema: 'https://json-schema.org/draft/2020-12/schema',
					$defs: {
						Alias: { $ref: '#/$defs/Tree' },
						Tree: { type: 'object', properties: { next: { $ref: '#/$defs/Alias' } } },
					},
					$ref: '#/$defs/Alias',
				},
				value: { next: {} },
				valid: true,
			},
			{
				schema: {
					$id: 'https://schemas.example.test/root',
					$defs: {
						Outer: {
							$id: 'folder/outer',
							$defs: { Text: { $id: 'inner', type: 'string' }, Alias: { $ref: 'inner' } },
						},
					},
					$ref: '#/$defs/Outer/$defs/Alias',
				},
				value: 'text',
				valid: true,
			},
			{
				schema: { type: 'object', properties: { next: { $ref: '#' } } },
				value: { next: {} },
				valid: true,
			},
			{
				schema: { $defs: { 'a/b~c space': { type: 'string' } }, $ref: '#/$defs/a~1b~0c%20space' },
				value: 'text',
				valid: true,
			},
			{
				schema: { $defs: { 'a/b': { type: 'string' } }, $ref: '#/%24defs/a~1b' },
				value: 'text',
				valid: true,
			},
			{
				schema: {
					$id: 'https://schemas.example.test/root',
					$defs: {
						Resource: {
							$id: 'child',
							$defs: { Text: { type: 'string' }, Alias: { $ref: '#/$defs/Text' } },
						},
					},
					$ref: 'child#/$defs/Alias',
				},
				value: 'text',
				valid: true,
			},
			{
				schema: {
					$id: 'https://schemas.example.test/root',
					$defs: {
						Resource: { $id: 'child', $defs: { Text: { $dynamicAnchor: 'text', type: 'string' } } },
					},
					$ref: 'child#text',
				},
				value: 'text',
				valid: true,
			},
			{
				schema: {
					$defs: { Resource: { $id: 'https://schemas.example.test/absolute', type: 'string' } },
					$ref: '#/$defs/Resource',
				},
				value: 'text',
				valid: true,
			},
		]) {
			const ast = {
				...sequence(),
				input: schema,
				output: schema,
				definitions: { Valid: { ...sequence(), input: schema, output: schema } },
			}
			const resolved = success(await new Registry({ backends: [] }).resolve(ast))
			expect(nodeDefinition(resolved.node).input.validate(value)).toBe(valid)
			expect(resolved.ast).toEqual(ast)
			const pipe = v.define<string, string>(() => '', { schema: () => schema })
			expect(
				Node.from({ input: pipe, output: pipe, run: () => ({ status: 'success', value: '' }) }),
			).toBeInstanceOf(Node)
		}
	})

	it('rejects data, containers, missing targets and dependencies hidden through eligible aliases before native acquisition', async () => {
		for (const schema of [
			{ $ref: '#/$defs', $defs: { Text: { type: 'string' } } },
			{ $ref: '#/properties', type: 'object', properties: { text: { type: 'string' } } },
			{
				$ref: '#/properties/value/default',
				type: 'object',
				properties: { value: { type: 'object', default: { $id: 1 } } },
			},
			{ $ref: '#/enum/0', enum: [{ $schema: 1 }] },
			{ $ref: '#/$defs/Missing' },
			{ $ref: '#hidden', examples: [{ $dynamicAnchor: 'hidden', type: 'string' }] },
			{ $ref: '#/$defs/Alias', $defs: { Alias: { $ref: '#/examples/0' } }, examples: [{ type: 'string' }] },
			{
				$ref: '#/$defs/Alias',
				$defs: { Alias: { $ref: 'https://json-schema.org/draft/2020-12/meta/validation#/$defs/stringArray' } },
			},
		]) {
			const messages = validation(
				await new Registry({ backends: [] }).resolve({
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
			const pipe = v.define<string, string>(() => '', { schema: () => schema })
			for (const construct of [
				() => Node.from({ input: pipe, output: v.string(), run: () => ({ status: 'success', value: '' }) }),
				() => Node.from({ input: v.string(), output: pipe, run: () => ({ status: 'success', value: '' }) }),
				() =>
					Node.from({
						input: v.string(),
						output: v.string(),
						continuation: pipe,
						run: () => ({ status: 'success', value: '' }),
					}),
				() =>
					Node.from({
						input: v.string(),
						output: v.string(),
						error: pipe,
						run: () => ({ status: 'success', value: '' }),
					}),
			]) {
				expect(construct).toThrow('Invalid Node contract')
			}
		}
	})

	it('indexes supported schema-bearing keyword locations without interpreting their data siblings', async () => {
		for (const { container, path } of [
			{ container: { properties: { $id: { type: 'string' } } }, path: '/properties/$id' },
			{ container: { patternProperties: { '^x': { type: 'string' } } }, path: '/patternProperties/%5Ex' },
			{ container: { dependentSchemas: { x: { type: 'string' } } }, path: '/dependentSchemas/x' },
			{ container: { dependencies: { x: { type: 'string' }, y: ['x'] } }, path: '/dependencies/x' },
			{ container: { definitions: { Text: { type: 'string' } } }, path: '/definitions/Text' },
			{ container: { allOf: [{ type: 'string' }] }, path: '/allOf/0' },
			{ container: { anyOf: [{ type: 'string' }] }, path: '/anyOf/0' },
			{ container: { oneOf: [{ type: 'string' }] }, path: '/oneOf/0' },
			{ container: { prefixItems: [{ type: 'string' }] }, path: '/prefixItems/0' },
			{ container: { not: { type: 'string' } }, path: '/not' },
			{ container: { if: { type: 'string' } }, path: '/if' },
			{ container: { then: { type: 'string' } }, path: '/then' },
			{ container: { else: { type: 'string' } }, path: '/else' },
			{ container: { items: { type: 'string' } }, path: '/items' },
			{ container: { contains: { type: 'string' } }, path: '/contains' },
			{ container: { additionalProperties: { type: 'string' } }, path: '/additionalProperties' },
			{ container: { propertyNames: { type: 'string' } }, path: '/propertyNames' },
			{ container: { unevaluatedProperties: { type: 'string' } }, path: '/unevaluatedProperties' },
			{ container: { unevaluatedItems: { type: 'string' } }, path: '/unevaluatedItems' },
			{ container: { contentSchema: { type: 'string' } }, path: '/contentSchema' },
		]) {
			const schema = { $defs: { Container: container }, $ref: '#/$defs/Container' + path }
			const result = success(await new Registry({ backends: [] }).resolve({ ...sequence(), input: schema }))
			expect(nodeDefinition(result.node).input.validate('text')).toBe(true)
		}
	})

	it.each([
		{
			$id: 'https://json-schema.org/draft/2020-12/meta/',
			$defs: {
				properties: {
					$id: 'child/',
					$defs: { Value: { $id: 'validation', $defs: { stringArray: { type: 'boolean' } } } },
					$ref: 'validation#/$defs/stringArray',
				},
			},
			$ref: '#/$defs/properties',
		},
		...['%FF', '%C0%AF', '%'].map((name) => ({ $defs: { Text: { type: 'string' } }, $ref: '#/$defs/' + name })),
	])(
		'rejects native-coordinate aliases and malformed fragments at all AST and code boundaries %#',
		async (schema) => {
			const messages = validation(
				await new Registry({ backends: [] }).resolve({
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
			let transformations = 0
			const pipe = v.define<string, string>(
				() => {
					transformations += 1
					return ''
				},
				{ schema: () => schema },
			)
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
				expect(construct).toThrow('Invalid Node contract')
			expect(transformations).toBe(0)
		},
	)

	it('guards every native reserved-name alias coordinate without banning legal names or local reentry', async () => {
		for (const name of ['properties', 'patternProperties', 'enum', 'dependencies', 'definitions']) {
			for (const ref of [
				'#/$defs/' + name,
				'#/$defs/' + name[0] + '%' + name.charCodeAt(1).toString(16) + name.slice(2),
			]) {
				const external = {
					$id: 'https://json-schema.org/draft/2020-12/meta/',
					$defs: {
						[name]: {
							$id: 'child/',
							$defs: { Value: { $id: 'validation', $defs: { stringArray: { type: 'boolean' } } } },
							$ref: 'validation#/$defs/stringArray',
						},
					},
					$ref: ref,
				}
				const result = await new Registry({ backends: [] }).resolve({
					...sequence(),
					input: external,
					output: external,
					definitions: { Invalid: { ...sequence(), input: external, output: external } },
				})
				expect(validation(result).map((message) => message.path)).toEqual([
					'input',
					'output',
					'definitions.Invalid.input',
					'definitions.Invalid.output',
				])
				const pipe = v.define<string, string>(() => '', { schema: () => external })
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
					expect(construct).toThrow('Invalid Node contract')
			}
			const local = {
				$id: 'https://schemas.example.test/root/',
				$defs: {
					[name]: {
						$id: 'child/',
						$defs: { Value: { $id: 'target', $defs: { Text: { type: 'boolean' } } } },
						$ref: 'target#/$defs/Text',
					},
					Actual: { $id: 'target', $defs: { Text: { type: 'string' } } },
				},
				$ref: '#/$defs/' + name,
			}
			const resolved = success(await new Registry({ backends: [] }).resolve({ ...sequence(), input: local }))
			expect(nodeDefinition(resolved.node).input.validate('text')).toBe(true)
			expect(nodeDefinition(resolved.node).input.validate(true)).toBe(false)
		}
	})

	it('preserves native fragment codecs for encoded, percent, Unicode and empty names without eager encoding', async () => {
		for (const [name, ref] of [
			['a/b~c', 'a~1b~0c'],
			['a%2Fb', 'a%252Fb'],
			['%FF', '%25FF'],
			['%', '%25'],
			['漢字', '%E6%BC%A2%E5%AD%97'],
			['é', '%C3%A9'],
			['', ''],
		] as const) {
			const schema = { $defs: { [name]: { type: 'string' }, '\ud800': true }, $ref: '#/$defs/' + ref }
			const resolved = success(await new Registry({ backends: [] }).resolve({ ...sequence(), input: schema }))
			expect(nodeDefinition(resolved.node).input.validate('text')).toBe(true)
			expect(resolved.ast).toEqual({ ...sequence(), input: schema })
		}
	})
})
