import { v } from 'valleyed'
import { describe, expect, it } from 'vitest'

import { InvocationHistory, Node, Registry, type NodeAST, type PreparedNodeAST } from '@gorchestra/nodes'

import { evaluateBinding } from '../binding'
import { nodeDefinition } from '../node'
import { sequence, validation, success, declaredInput } from './sequence-fixture'

function actualNode() {
	return Node.from({ input: v.string(), output: v.boolean(), run: () => ({ status: 'success', value: true }) })
}

describe('real sequence Registry construction', () => {
	it('constructs an unregistered root without synthetic names or defaults in prepared data', async () => {
		const registry = new Registry({ backends: [] })
		const ast = sequence()
		const result = success(await registry.resolve(ast))
		expect(result.ast).toEqual(ast)
		expect(result.ast).not.toBe(ast)
		const retained = nodeDefinition(result.node)
		expect(retained.input).toBeUndefined()
		const unconstrained = success(await registry.resolve({ ...ast, input: {} }))
		expect(declaredInput(unconstrained.node).schema).toEqual({})
		expect(declaredInput(unconstrained.node).validate(undefined)).toBe(true)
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
					input: { type: 'string' },
					steps: [{ id: 'review', type: 'Review', input: { bind: 'literal', value: 'Draft' } }],
				},
				Review: { type: 'reference', module: 'tools', export: 'Review' },
			},
			steps: [
				{ id: 'one', type: 'Local', input: { bind: 'literal', value: 'Draft' } },
				{ id: 'two', type: 'Local', input: { bind: 'literal', value: 'Draft' } },
			],
		}
		const result = success(await registry.resolve(ast))
		const root = nodeDefinition(result.node)
		expect(root.steps[0]!.node).not.toBe(root.steps[1]!.node)
		const first = nodeDefinition(root.steps[0]!.node)
		const second = nodeDefinition(root.steps[1]!.node)
		expect(declaredInput(root.steps[0]!.node).validate).toBe(declaredInput(root.steps[1]!.node).validate)
		expect(first.publicOutput.validate).toBe(second.publicOutput.validate)
		expect(first.steps[0]!.node).toBe(imported)
		expect(second.steps[0]!.node).toBe(imported)
		expect(root.steps[0]!.bindingVisibility).toEqual({ input: false, steps: [] })
		expect(root.steps[1]!.bindingVisibility).toEqual({ input: false, steps: ['one'] })
		expect(first.steps[0]!.bindingVisibility).toEqual({ input: true, steps: [] })
		if (root.finalizer?.type !== 'binding') throw new Error('Expected finalizer')
		expect(root.finalizer.bindingVisibility).toEqual({ input: false, steps: ['one', 'two'] })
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
					input: { type: 'string' },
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
				backends: [
					{
						load: () => ({
							status: 'success',
							version: 'v1',
							exports: {
								Review: Node.from({
									output: v.boolean(),
									run: () => ({ status: 'success', value: true }),
								}),
							},
						}),
					},
				],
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

	it('accepts implemented empty composites and rejects invalid Binding scopes, malformed fields, nested definitions and blank IDs', async () => {
		const registry = new Registry({ backends: [] })
		for (const returns of [
			{ bind: 'object', fields: {} },
			{ bind: 'array', items: [] },
		])
			expect(success(await registry.resolve({ ...sequence(), returns })).ast).toEqual({ ...sequence(), returns })
		for (const binding of [
			{ bind: 'input' },
			{ bind: 'step', step: 'a', channel: 'output' },
			{ bind: 'object' },
			{ bind: 'array' },
			{ bind: 'custom' },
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
		const pipeline = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
			.step('initialWork', initial, (b) => b.literal('Draft'))
			.step('later', actualNode(), (b) => b.literal('Draft'))
		const registry = new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Pipeline: pipeline } }) }],
		})
		const result = success(await registry.resolve({ type: 'reference', module: 'tools', export: 'Pipeline' }))
		expect(result.node).toBe(pipeline)
		expect(result.ast).toEqual({ type: 'reference', module: 'tools', export: 'Pipeline', version: 'v1' })
		for (const node of [
			result.ast,
			success(await registry.resolve({ ...sequence(), input: { type: 'string' } })).ast,
		]) {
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
		const records: Record<string, unknown>[] = [
			{
				id: 'I1',
				run: ['E1'],
				scope: [],
				stage: { type: 'initial', node: result.ast, input: 'Draft' },
				turn: { type: 'start' },
			},
		]
		let current = 'I1'
		for (;;) {
			const record = records.find((record) => record['id'] === current)
			if (record === undefined) throw new Error('Expected admitted work')
			const history = await InvocationHistory.compile(
				{ registry, getChildResult: () => Promise.resolve({ status: 'none' }) },
				JSON.stringify(records),
				current,
			)
			record['prepared'] = { at: 'host', outcome: history.prepare() }
			record['returned'] = { at: 'host', outcome: await history.run() }
			record['processed'] = { at: 'host', outcome: history.process() }
			if (current === 'I2')
				expect(record['processed']).toEqual({ at: 'host', outcome: { status: 'success', value: 'Draft' } })
			const next = history.next()
			if (next.length === 0) {
				expect(record['processed']).toEqual({ at: 'host', outcome: { status: 'success', value: true } })
				break
			}
			const instruction = next[0]
			if (instruction === undefined) throw new Error('Expected successor')
			current = `I${records.length + 1}`
			records.push({
				id: current,
				run: instruction.run,
				scope: instruction.scope,
				stage: instruction.stage,
				turn: instruction.turn,
			})
		}
		expect(runs).toBe(1)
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
