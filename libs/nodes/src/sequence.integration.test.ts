import { PipeError, v } from 'valleyed'
import { describe, expect, it } from 'vitest'

import { Binding, InvocationHistory, Node, Registry, type NodeAST, type PreparedNodeAST } from '@gorchestra/nodes'

import { evaluateBinding } from './binding'
import { nodeDefinition } from './node'

function sequence(): Omit<Extract<NodeAST, { type: 'sequence' }>, 'definitions'> {
	return { type: 'sequence', output: { type: 'boolean' }, returns: { bind: 'literal', value: true } }
}

function actualNode() {
	return Node.from({ input: v.string(), output: v.boolean(), run: () => ({ status: 'success', value: true }) })
}

function validation(result: Awaited<ReturnType<Registry['resolve']>>) {
	if (result.status !== 'failure' || result.error.code !== 'validation') throw new Error('Expected native validation')
	expect(result.error.pipeError).toBeInstanceOf(PipeError)
	return result.error.pipeError.messages
}

function success(result: Awaited<ReturnType<Registry['resolve']>>) {
	if (result.status !== 'success') throw new Error('Expected construction success', { cause: result })
	return result
}

describe('real sequence Registry construction', () => {
	it('constructs an unregistered root without synthetic names or defaults in prepared data', async () => {
		const registry = new Registry({ backends: [] })
		const ast = sequence()
		const result = success(await registry.resolve(ast))
		expect(result.ast).toEqual(ast)
		expect(result.ast).not.toBe(ast)
		const retained = nodeDefinition(result.node)
		expect(retained.input.schema).toEqual({})
		expect(retained.input.validate(undefined)).toBe(true)
		expect(retained.output.schema).toEqual({})
		expect(retained.output.validate('initial string')).toBe(true)
		expect(retained.publicOutput.validate('initial string')).toBe(false)
		expect(retained.publicOutput.validate(true)).toBe(true)
		expect(retained.steps).toEqual([])
		expect(retained.finalizer?.type).toBe('binding')
		expect(result.node).toBeInstanceOf(Node)
	})

	it('reuses compiled local contracts but constructs separate local Nodes with captured import leaves', async () => {
		const imported = actualNode()
		const registry = new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Review: imported } }) }],
		})
		const ast = {
			...sequence(),
			definitions: {
				Local: {
					...sequence(),
					steps: [{ id: 'review', type: 'Review', input: { bind: 'literal', value: 'Draft' } }],
				},
				Review: { type: 'reference', module: 'tools', export: 'Review' },
			},
			steps: [
				{ id: 'one', type: 'Local' },
				{ id: 'two', type: 'Local' },
			],
		}
		const result = success(await registry.resolve(ast))
		const root = nodeDefinition(result.node)
		expect(root.steps[0]!.node).not.toBe(root.steps[1]!.node)
		const first = nodeDefinition(root.steps[0]!.node)
		const second = nodeDefinition(root.steps[1]!.node)
		expect(first.input.validate).toBe(second.input.validate)
		expect(first.publicOutput.validate).toBe(second.publicOutput.validate)
		expect(first.steps[0]!.node).toBe(imported)
		expect(second.steps[0]!.node).toBe(imported)
	})

	it('pins the complete explicit root namespace with forward and nested independent IDs', async () => {
		const imported = actualNode()
		let runs = 0
		const registry = new Registry({
			backends: [
				{
					load: () => {
						runs += 1
						return { status: 'success', version: 'exact-1', exports: { Review: imported } }
					},
				},
			],
		})
		const ast: Extract<NodeAST, { type: 'sequence' }> = {
			...sequence(),
			input: { type: 'string' },
			definitions: {
				Outer: {
					...sequence(),
					steps: [{ id: 'same', type: 'Later', input: { bind: 'literal', value: 'Draft' } }],
				},
				Later: { type: 'reference', module: 'tools', export: 'Review', selector: 'stable' },
				Unused: { ...sequence(), input: false },
			},
			steps: [{ id: 'same', type: 'Outer', input: { bind: 'literal', value: 'Draft' } }],
		}
		const result = success(await registry.resolve(ast))
		expect(result.ast).toEqual({
			...ast,
			definitions: {
				...ast.definitions,
				Later: { type: 'reference', module: 'tools', export: 'Review', version: 'exact-1' },
			},
		})
		expect(runs).toBe(1)
		const root = nodeDefinition(result.node)
		const nested = nodeDefinition(root.steps[0]!.node)
		expect(nested.steps[0]!.node).toBe(imported)
		expect(root.steps[0]!.id).toBe('same')
		expect(nested.steps[0]!.id).toBe('same')
		expect(JSON.parse(JSON.stringify(result.ast))).toEqual(result.ast)
		const restored = success(await registry.resolve(JSON.stringify(result.ast)))
		expect(restored.ast).toEqual(result.ast)
		expect(runs).toBe(1)
	})

	it('reuses each moving/default request across exports after settlement and refreshes later calls', async () => {
		for (const selector of [undefined, 'stable']) {
			let loads = 0
			const node = actualNode()
			const registry = new Registry({
				backends: [
					{ load: () => ({ status: 'success', version: `v${++loads}`, exports: { A: node, B: node } }) },
				],
			})
			const ast: NodeAST = {
				...sequence(),
				definitions: {
					A: {
						type: 'reference',
						module: 'tools',
						export: 'A',
						...(selector === undefined ? {} : { selector }),
					},
					B: {
						type: 'reference',
						module: 'tools',
						export: 'B',
						...(selector === undefined ? {} : { selector }),
					},
				},
			}
			for (const version of ['v1', 'v2']) {
				const result = success(await registry.resolve(ast))
				if (result.ast.type !== 'sequence') throw new Error('Expected sequence')
				expect(result.ast.definitions).toEqual({
					A: { type: 'reference', module: 'tools', export: 'A', version },
					B: { type: 'reference', module: 'tools', export: 'B', version },
				})
			}
			expect(loads).toBe(2)
		}
	})

	it('snapshots AST before await and detaches retained literals and schema defaults from callers', async () => {
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const imported = actualNode()
		const registry = new Registry({
			backends: [
				{
					load: async () => {
						await gate
						return { status: 'success', version: 'v1', exports: { Review: imported } }
					},
				},
			],
		})
		const ast = {
			...sequence(),
			definitions: { Review: { type: 'reference' as const, module: 'tools', export: 'Review' } },
			output: { type: 'object', properties: { role: { type: 'string', default: 'reviewer' } } },
			returns: { bind: 'literal' as const, value: {} },
			steps: [{ id: 'review', type: 'Review', input: { bind: 'literal' as const, value: 'Draft' } }],
		}
		const resolving = registry.resolve(ast)
		ast.steps[0]!.input.value = 'Changed'
		ast.definitions.Review.module = 'Changed'
		ast.output.properties.role.default = 'Changed'
		release()
		const result = success(await resolving)
		const retained = nodeDefinition(result.node)
		expect(evaluateBinding(retained.steps[0]!.input!)).toBe('Draft')
		if (retained.finalizer?.type !== 'binding') throw new Error('Expected explicit return')
		const first = evaluateBinding(retained.finalizer.binding)
		expect(retained.publicOutput.validate(first)).toBe(true)
		expect(first).toEqual({ role: 'reviewer' })
		expect(evaluateBinding(retained.finalizer.binding)).toEqual({})
		if (result.ast.type !== 'sequence') throw new Error('Expected sequence')
		expect(result.ast.definitions?.Review).toEqual({
			type: 'reference',
			module: 'tools',
			export: 'Review',
			version: 'v1',
		})
		if (typeof result.ast.output !== 'object') throw new Error('Expected object schema')
		Reflect.set(result.ast.output, 'type', 'number')
		expect(retained.publicOutput.validate({})).toBe(true)
	})

	it('preserves omitted step input as absence instead of literal undefined or forwarding', async () => {
		const result = success(
			await new Registry({
				backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Review: actualNode() } }) }],
			}).resolve({
				...sequence(),
				definitions: { Review: { type: 'reference', module: 'tools', export: 'Review' } },
				steps: [{ id: 'review', type: 'Review' }],
			}),
		)
		expect(nodeDefinition(result.node).steps[0]).not.toHaveProperty('input')
		if (result.ast.type !== 'sequence') throw new Error('Expected sequence')
		expect(result.ast.steps?.[0]).toEqual({ id: 'review', type: 'Review' })
	})

	it('rejects cycles and unavailable names before any backend acquisition with native paths', async () => {
		let loads = 0
		const registry = new Registry({
			backends: [
				{
					load: () => {
						loads += 1
						return { status: 'not-found' }
					},
				},
			],
		})
		const imported = { type: 'reference', module: 'tools', export: 'Review' }
		const cyclic = {
			...sequence(),
			definitions: {
				A: { ...sequence(), steps: [{ id: 'a', type: 'B' }] },
				B: { ...sequence(), steps: [{ id: 'b', type: 'A' }] },
				Unused: imported,
			},
		}
		expect(
			validation(await registry.resolve(cyclic)).some(
				(message) => message.message === 'Definition cycle' && message.path?.startsWith('definitions.'),
			),
		).toBe(true)
		const missing = {
			...sequence(),
			definitions: { Imported: imported },
			steps: [
				{ id: 'x', type: 'Missing' },
				{ id: 'x', type: 'Other' },
			],
		}
		expect(validation(await registry.resolve(missing)).map((message) => message.path)).toEqual([
			'steps.0.type',
			'steps.1.id',
			'steps.1.type',
		])
		expect(loads).toBe(0)
	})

	it('rejects prototype-forged Node exports as native export validation', async () => {
		const forged: unknown = Object.create(Node.prototype)
		const registry = new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Forged: forged } }) }],
		})
		expect(validation(await registry.resolve({ type: 'reference', module: 'tools', export: 'Forged' }))).toEqual([
			{ message: 'Export is not a Node', value: forged, path: 'export' },
		])
	})

	it('validates every unused reference and schema, collecting sibling native paths', async () => {
		const registry = new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Helper: false } }) }],
		})
		const result = await registry.resolve({
			...sequence(),
			output: { type: 'string', minLenght: 1 },
			definitions: {
				Missing: { type: 'reference', module: 'tools', export: 'Absent' },
				Helper: { type: 'reference', module: 'tools', export: 'Helper' },
				Unused: {
					...sequence(),
					input: { type: 'string', format: 'unknown-format' },
					output: { $ref: '#/$defs/Missing' },
				},
			},
		})
		expect(validation(result).map((message) => message.path)).toEqual([
			'definitions.Missing.export',
			'definitions.Helper.export',
			'output',
			'definitions.Unused.input',
			'definitions.Unused.output',
		])
	})

	it('retains acquired positive cache after later schema or reference validation failure', async () => {
		for (const invalid of [
			{ output: { type: 'string', minLenght: 1 } },
			{ definitions: { Broken: { type: 'reference', module: 'tools', export: 'Missing' } } },
		]) {
			let loads = 0
			const node = actualNode()
			const registry = new Registry({
				backends: [
					{
						load: () => {
							loads += 1
							return { status: 'success', version: 'v1', exports: { Review: node } }
						},
					},
				],
			})
			const base = {
				...sequence(),
				definitions: { Review: { type: 'reference', module: 'tools', export: 'Review' } },
			}
			validation(
				await registry.resolve({
					...base,
					...invalid,
					definitions: { ...base.definitions, ...invalid.definitions },
				}),
			)
			const result = success(
				await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'v1' }),
			)
			expect(result.node).toBe(node)
			expect(loads).toBe(1)
		}
	})

	it('accepts exact nonblank names including prototype-looking keys without fallback', async () => {
		const ast: unknown = JSON.parse(
			JSON.stringify({
				...sequence(),
				definitions: { ['__proto__']: sequence(), [' constructor ']: sequence() },
				steps: [
					{ id: ' exact ', type: '__proto__' },
					{ id: 'exact', type: ' constructor ' },
				],
			}),
		)
		const result = success(await new Registry({ backends: [] }).resolve(ast))
		expect(result.ast).toEqual(ast)
		expect(nodeDefinition(result.node).steps.map((step) => step.id)).toEqual([' exact ', 'exact'])
	})

	it('rejects unsupported Binding variants, malformed fields, nested definitions and blank IDs', async () => {
		const registry = new Registry({ backends: [] })
		for (const binding of [
			{ bind: 'input' },
			{ bind: 'step', step: 'a', channel: 'output' },
			{ bind: 'object', fields: {} },
			{ bind: 'array', items: [] },
			{ bind: 'literal' },
			{ bind: 'literal', value: undefined },
		]) {
			validation(await registry.resolve({ ...sequence(), returns: binding }))
			validation(
				await registry.resolve({
					...sequence(),
					definitions: { Local: sequence() },
					steps: [{ id: 'local', type: 'Local', input: binding }],
				}),
			)
		}
		for (const ast of [
			{ ...sequence(), extra: true },
			{ ...sequence(), input: 0 },
			{ ...sequence(), output: [] },
			{ ...sequence(), definitions: { Blank: { ...sequence(), definitions: {} } } },
			{ ...sequence(), definitions: { ' ': sequence() } },
			{ ...sequence(), steps: [{ id: ' ', type: 'Local' }] },
		])
			validation(await registry.resolve(ast))
	})

	it('collects sibling AST shape diagnostics inside local definitions without recursive fail-early', async () => {
		const messages = validation(
			await new Registry({ backends: [] }).resolve({
				...sequence(),
				definitions: {
					Invalid: {
						...sequence(),
						steps: [
							{ id: '', type: ' ' },
							{ id: ' ', type: '' },
						],
					},
				},
			}),
		)
		expect(messages.map((message) => message.path)).toEqual([
			'definitions.Invalid.steps.0.id',
			'definitions.Invalid.steps.0.type',
			'definitions.Invalid.steps.1.id',
			'definitions.Invalid.steps.1.type',
		])
	})

	it('uses direct false/true schemas without Valleyed export conversion or truthiness defaults', async () => {
		const registry = new Registry({ backends: [] })
		for (const input of [false, true, {}, { type: 'string' }]) {
			const result = success(await registry.resolve({ ...sequence(), input, output: false }))
			const retained = nodeDefinition(result.node)
			expect(retained.input.schema).toEqual(input)
			expect(retained.input.validate(undefined)).toBe(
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
		const retained = nodeDefinition(success(await registry.resolve({ ...sequence(), input })).node)
		const value = { tree: { next: {} }, email: 'a@example.test' }
		expect(retained.input.validate(value)).toBe(true)
		expect(value).toEqual({ tree: { next: {} }, email: 'a@example.test', score: 0 })
		const invalid = { email: false, score: '0', extra: true }
		expect(retained.input.validate(invalid)).toBe(false)
		expect(retained.input.validate.errors).toHaveLength(3)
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
			const contract = nodeDefinition(resolved.node).input
			expect(contract.validate(schema.type === 'object' ? {} : 'text')).toBe(true)
			expect(resolved.ast).toEqual({
				...sequence(),
				input: schema,
				output: schema,
				definitions: { Valid: { ...sequence(), input: schema, output: schema } },
			})
		}
	})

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
			expect(nodeDefinition(resolved.node).input.validate(value)).toBe(true)
			expect(value).toEqual({ value: target })
			expect(resolved.ast).toEqual({
				...sequence(),
				input: schema,
				output: schema,
				definitions: { Valid: { ...sequence(), input: schema, output: schema } },
			})
		}
	})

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

	it('accepts cyclic local pointers within actual schema locations', async () => {
		const schema = {
			$ref: '#/$defs/Tree',
			$defs: { Tree: { type: 'object', properties: { next: { $ref: '#/$defs/Tree' } } } },
		}
		const resolved = success(await new Registry({ backends: [] }).resolve({ ...sequence(), input: schema }))
		expect(nodeDefinition(resolved.node).input.validate({ next: { next: {} } })).toBe(true)
		expect(resolved.ast).toEqual({ ...sequence(), input: schema })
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

	it('accepts native-supported unused boolean definitions with unencodable member names', async () => {
		const schema = { $defs: { '\ud800': true }, type: 'string' }
		const ast = {
			...sequence(),
			input: schema,
			output: schema,
			definitions: { Valid: { ...sequence(), input: schema, output: schema } },
		}
		const resolved = success(await new Registry({ backends: [] }).resolve(ast))
		expect(nodeDefinition(resolved.node).input.validate('text')).toBe(true)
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

	it('keeps unexpected getter, export and Node construction exceptions as safe resolution failures', async () => {
		for (const cause of [
			new TypeError('private type fault'),
			new SyntaxError('private syntax fault'),
			new URIError('private URI fault'),
		]) {
			const ast = {
				...sequence(),
				get input() {
					throw cause
				},
			}
			const getterRegistry = new Registry({ backends: [] })
			expect(await getterRegistry.resolve(ast)).toEqual({
				status: 'failure',
				error: { code: 'resolution', message: 'Node resolution failed' },
			})
			for (const load of [
				() => ({
					status: 'success' as const,
					version: 'v1',
					exports: {
						get Broken() {
							throw cause
						},
					},
				}),
				() => {
					const input = v.define<string, string>(() => '', {
						schema: () => {
							throw cause
						},
					})
					return {
						status: 'success' as const,
						version: 'v1',
						exports: {
							Broken: Node.from({
								input,
								output: v.string(),
								run: () => ({ status: 'success', value: '' }),
							}),
						},
					}
				},
			]) {
				const registry = new Registry({ backends: [{ load }] })
				expect(await registry.resolve({ type: 'reference', module: 'tools', export: 'Broken' })).toEqual({
					status: 'failure',
					error: { code: 'resolution', message: 'Node resolution failed' },
				})
			}
		}
	})

	it('persists authored composition as one whole exact export and admits real runtime without eager execution', async () => {
		let runs = 0
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				runs += 1
				return { status: 'success', value: 'Draft' }
			},
		})
		const pipeline = initial
			.returns(v.boolean(), Binding.literal(true))
			.step('later', actualNode(), Binding.literal('Draft'))
		const registry = new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Pipeline: pipeline } }) }],
		})
		const result = success(await registry.resolve({ type: 'reference', module: 'tools', export: 'Pipeline' }))
		expect(result.node).toBe(pipeline)
		expect(result.ast).toEqual({ type: 'reference', module: 'tools', export: 'Pipeline', version: 'v1' })
		for (const node of [result.ast, success(await registry.resolve(sequence())).ast]) {
			const history = await InvocationHistory.compile(
				{ registry, getChildResult: () => Promise.resolve({ status: 'none' }) },
				[
					{
						id: 'I1',
						run: ['E1'],
						scope: [],
						stage: { type: 'initial', node, input: 'Draft' },
						turn: { type: 'start' },
					},
				],
				'I1',
			)
			expect(history.canWork()).toBe(true)
			expect(history.next()).toEqual([])
			expect(history.prepare()).toEqual({ status: 'success', value: 'Draft' })
		}
		expect(runs).toBe(0)
	})

	it('exposes complete exact prepared AST for child calls with whole-value absence', () => {
		const prepared: PreparedNodeAST = {
			type: 'sequence',
			definitions: { Exact: { type: 'reference', module: 'tools', export: 'Review', version: 'v1' } },
			output: true,
			returns: { bind: 'literal', value: true },
		}
		const node = Node.from({
			input: v.string(),
			output: v.boolean(),
			continuation: v.null(),
			run: () => ({ status: 'callChildren', children: [{ id: 'review', node: prepared }], continuation: null }),
		})
		expect(node).toBeInstanceOf(Node)
	})
})
