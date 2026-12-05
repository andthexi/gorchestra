import { PipeError, v } from 'valleyed'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
	Node,
	Registry,
	type BackendLoadRequest,
	type BackendLoadResult,
	type RegistryBackend,
	type ReferenceNodeAST,
	type PreparedReferenceNodeAST,
	type ResolveResult,
	type JSONValue,
} from '@gorchestra/nodes'

const createNode = () =>
	Node.from({ input: v.string(), output: v.string(), run: () => ({ status: 'success', value: '' }) })

function untypedRegistry(
	load: (request: BackendLoadRequest) => unknown,
	later: readonly RegistryBackend[] = [],
): Registry {
	const registry: unknown = Reflect.construct(Registry, [{ backends: [{ load }, ...later] }])
	if (!(registry instanceof Registry)) throw new Error('Expected Registry')
	return registry
}

function validation(result: ResolveResult): PipeError {
	if (result.status !== 'failure' || result.error.code !== 'validation') throw new Error('Expected validation')
	expect(result.error.pipeError).toBeInstanceOf(PipeError)
	return result.error.pipeError
}

describe('Registry reference resolution', () => {
	it('pins a backend default without running or wrapping the selected Node', async () => {
		let executions = 0
		const node = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: () => {
				executions += 1
				return { status: 'success', value: true }
			},
		})
		const requests: unknown[] = []
		const registry = new Registry({
			backends: [
				{
					load(request) {
						requests.push(request)
						return { status: 'success', version: 'release-7', exports: { Review: node } }
					},
				},
			],
		})
		const result = await registry.resolve({ type: 'reference', module: 'review-tools', export: 'Review' })
		expect(requests).toEqual([{ module: 'review-tools' }])
		expect(result).toEqual({
			status: 'success',
			node,
			ast: { type: 'reference', module: 'review-tools', export: 'Review', version: 'release-7' },
		})
		expect(executions).toBe(0)
	})
	it('restores exact identities and retains modules after an invalid export', async () => {
		const node = createNode()
		let loads = 0
		const registry = new Registry({
			backends: [
				{
					load: () => {
						loads += 1
						return { status: 'success', version: 'stable', exports: { Review: node, Alias: node } }
					},
				},
			],
		})
		const missing = await registry.resolve({
			type: 'reference',
			module: 'tools',
			export: 'Missing',
			selector: 'stable',
		})
		expect(missing.status).toBe('failure')
		const first = await registry.resolve({
			type: 'reference',
			module: 'tools',
			export: 'Review',
			version: 'stable',
		})
		const alias = await registry.resolve({ type: 'reference', module: 'tools', export: 'Alias', version: 'stable' })
		expect(loads).toBe(1)
		if (first.status !== 'success' || alias.status !== 'success') throw new Error('Expected reference success')
		expect(first.node).toBe(node)
		expect(alias.node).toBe(node)
		if (first.ast.type !== 'reference') throw new Error('Expected reference')
		first.ast.module = 'changed'
		expect(alias.ast).toEqual({ type: 'reference', module: 'tools', export: 'Alias', version: 'stable' })
	})

	it('shares concurrent matching requests but refreshes later moving requests', async () => {
		const node = createNode()
		const gate = Promise.withResolvers<void>()
		const requests: unknown[] = []
		const registry = new Registry({
			backends: [
				{
					async load(request) {
						requests.push(request)
						await gate.promise
						return {
							status: 'success',
							version: `release-${requests.length}`,
							exports: { Review: node, Alias: node },
						}
					},
				},
			],
		})
		const first = registry.resolve({ type: 'reference', module: 'tools', export: 'Review', selector: 'stable' })
		const second = registry.resolve({ type: 'reference', module: 'tools', export: 'Alias', selector: 'stable' })
		gate.resolve()
		expect((await first).status).toBe('success')
		expect((await second).status).toBe('success')
		expect(requests).toEqual([{ module: 'tools', selector: 'stable' }])
		await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', selector: 'stable' })
		expect(requests).toHaveLength(2)
	})

	it('rejects invalid ASTs before acquisition with native validation diagnostics', async () => {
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
		for (const ast of [
			null,
			[],
			{},
			{ type: 'sequence' },
			{ type: 'reference', module: '', export: 'Review' },
			{ type: 'reference', module: 'tools', export: '  ' },
			{ type: 'reference', module: 'tools', export: 'Review', selector: ' ' },
			{ type: 'reference', module: 'tools', export: 'Review', version: '' },
			{ type: 'reference', module: 'tools', export: 'Review', version: 'stable', selector: 'stable' },
			{ type: 'reference', module: 'tools', export: 'Review', extra: true },
			{ type: 'reference', module: 'tools', export: 'Review', selector: undefined, version: 'stable' },
		]) {
			const result = await registry.resolve(ast)
			if (result.status !== 'failure' || result.error.code !== 'validation')
				throw new Error('Expected validation')
			expect(result.error.pipeError).toBeInstanceOf(PipeError)
			expect(result.error.pipeError.messages.length).toBeGreaterThan(0)
		}
		expect(loads).toBe(0)
	})

	it('contains clone and getter exceptions without exposing thrown diagnostics', async () => {
		const registry = new Registry({ backends: [] })
		for (const ast of [
			{ type: 'reference', module: 'tools', export: 'Review', extra: () => 1 },
			{
				get type() {
					throw new Error('secret diagnostic')
				},
			},
		])
			expect(await registry.resolve(ast)).toEqual({
				status: 'failure',
				error: { code: 'resolution', message: 'Node resolution failed' },
			})
	})

	it('keeps backend configuration fixed without freezing host state', async () => {
		const node = createNode()
		const calls: string[] = []
		const first: RegistryBackend & { available: boolean } = {
			available: false,
			load() {
				calls.push('first')
				return this.available
					? { status: 'success', version: 'one', exports: { Review: node } }
					: { status: 'not-found' }
			},
		}
		const second: RegistryBackend = {
			load: () => {
				calls.push('second')
				return { status: 'success', version: 'two', exports: { Review: node } }
			},
		}
		const backends = [first, second]
		const registry = new Registry({ backends })
		backends.reverse()
		backends.pop()
		expect((await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' })).status).toBe(
			'success',
		)
		expect(calls).toEqual(['first', 'second'])
		expect(Object.isFrozen(first)).toBe(false)
		first.available = true
		calls.length = 0
		await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' })
		expect(calls).toEqual(['first'])
	})

	it('rejects malformed constructor dependencies before loading', () => {
		let loads = 0
		const load = (): BackendLoadResult => {
			loads += 1
			return { status: 'not-found' }
		}
		for (const dependencies of [
			undefined,
			null,
			[],
			{},
			{ backends: null },
			{ backends: {} },
			{ backends: [null] },
			{ backends: [{}] },
			{ backends: [{ load: true }] },
			{ backends: [{ load }], globals: {} },
			{
				get backends() {
					throw new Error('hidden')
				},
			},
			{
				backends: [
					{
						get load() {
							throw new Error('hidden')
						},
					},
				],
			},
		])
			expect(() => {
				Reflect.construct(Registry, [dependencies])
			}).toThrow(TypeError)
		expect(loads).toBe(0)
	})

	it('reports missing modules and selected non-Node exports without fallback', async () => {
		validation(
			await new Registry({ backends: [] }).resolve({ type: 'reference', module: 'tools', export: 'Review' }),
		)
		let fallback = 0
		for (const exports of [{}, { Review: null }, { Review: () => 1 }, { Review: { run: () => 1 } }]) {
			const registry = new Registry({
				backends: [
					{ load: () => ({ status: 'success', version: 'one', exports }) },
					{
						load: () => {
							fallback += 1
							return { status: 'success', version: 'two', exports: { Review: createNode() } }
						},
					},
				],
			})
			expect(
				validation(
					await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' }),
				).messages.map((m) => m.path),
			).toContain('export')
		}
		expect(fallback).toBe(0)
	})

	it('preserves request kind and exact strings without export selection', async () => {
		const node = createNode()
		const requests: BackendLoadRequest[] = []
		const registry = new Registry({
			backends: [
				{
					load(request) {
						requests.push(request)
						return {
							status: 'success',
							version: request.version ?? `release-${requests.length}`,
							exports: { ' Review ': node },
						}
					},
				},
			],
		})
		for (const identity of [
			{},
			{ selector: 'stable' },
			{ version: 'stable' },
			{ selector: 'release-1' },
			{ version: ' 1 ' },
		]) {
			const result = await registry.resolve({
				type: 'reference',
				module: ' tools ',
				export: ' Review ',
				...identity,
			})
			expect(result.status).toBe('success')
		}
		expect(requests).toEqual([
			{ module: ' tools ' },
			{ module: ' tools ', selector: 'stable' },
			{ module: ' tools ', version: 'stable' },
			{ module: ' tools ', selector: 'release-1' },
			{ module: ' tools ', version: ' 1 ' },
		])
	})

	it('stops on operational failure and forwards its exact string', async () => {
		let fallback = 0
		for (const error of ['', 'Module store access denied', '  preserved  ']) {
			const registry = new Registry({
				backends: [
					{ load: () => ({ status: 'failure', error }) },
					{
						load: () => {
							fallback += 1
							return { status: 'not-found' }
						},
					},
				],
			})
			expect(await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' })).toEqual({
				status: 'failure',
				error: { code: 'resolution', message: error },
			})
		}
		expect(fallback).toBe(0)
	})

	it('stops on malformed backend data without retaining or interpreting it', async () => {
		const node = createNode()
		for (const malformed of [
			undefined,
			null,
			[],
			{},
			{ status: 'success', exports: { Review: node } },
			{ status: 'success', version: ' ', exports: { Review: node } },
			{ status: 'success', version: 'one', exports: [] },
			{ status: 'success', version: 'one', exports: null },
			{ status: 'success', version: 'one', exports: { Review: node }, extra: 1 },
			{ status: 'not-found', exports: {} },
			{ status: 'failure', error: { message: 'invalid' } },
			{ status: 'failure', error: 'invalid', version: 'one' },
			{ status: 'other' },
		]) {
			let loads = 0
			let fallback = 0
			const registry = untypedRegistry(() => {
				loads += 1
				return loads === 1 ? malformed : { status: 'success', version: 'one', exports: { Review: node } }
			}, [
				{
					load: () => {
						fallback += 1
						return { status: 'not-found' }
					},
				},
			])
			expect(
				await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'one' }),
			).toEqual({ status: 'failure', error: { code: 'resolution', message: 'Invalid backend result' } })
			expect(
				(await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'one' }))
					.status,
			).toBe('success')
			expect(loads).toBe(2)
			expect(fallback).toBe(0)
		}
	})

	it('does not cache or retry mismatched exact versions', async () => {
		const node = createNode()
		let loads = 0
		let fallback = 0
		const registry = new Registry({
			backends: [
				{
					load: () => {
						loads += 1
						return { status: 'success', version: loads === 1 ? 'other' : 'one', exports: { Review: node } }
					},
				},
				{
					load: () => {
						fallback += 1
						return { status: 'not-found' }
					},
				},
			],
		})
		expect(
			await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'one' }),
		).toEqual({
			status: 'failure',
			error: { code: 'resolution', message: 'Backend returned a different exact version' },
		})
		expect(
			(await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'one' })).status,
		).toBe('success')
		expect(loads).toBe(2)
		expect(fallback).toBe(0)
	})

	it('snapshots unknown reference data before any awaited backend work', async () => {
		const node = createNode()
		const entered = Promise.withResolvers<void>()
		const gate = Promise.withResolvers<void>()
		const ast = { type: 'reference', module: 'tools', export: 'Review', selector: 'stable' }
		const requests: BackendLoadRequest[] = []
		const registry = new Registry({
			backends: [
				{
					async load(request) {
						requests.push(request)
						entered.resolve()
						await gate.promise
						return { status: 'success', version: 'one', exports: { Review: node } }
					},
				},
			],
		})
		const pending = registry.resolve(ast)
		ast.module = 'changed-before-load'
		await entered.promise
		ast.export = 'changed-after-load'
		ast.selector = 'changed'
		gate.resolve()
		const result = await pending
		expect(requests).toEqual([{ module: 'tools', selector: 'stable' }])
		expect(result).toEqual({
			status: 'success',
			node,
			ast: { type: 'reference', module: 'tools', export: 'Review', version: 'one' },
		})
	})

	it('copies cached export mappings without freezing live exported values', async () => {
		const node = createNode()
		const helper = { value: 'live' }
		const callback = () => 1
		const contract = v.string()
		const exports: Record<string, unknown> = { Review: node, helper, callback, contract }
		const module = { status: 'success' as const, version: 'one', exports }
		let loads = 0
		const registry = new Registry({
			backends: [
				{
					load: () => {
						loads += 1
						return module
					},
				},
			],
		})
		expect((await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' })).status).toBe(
			'success',
		)
		exports.Review = createNode()
		delete exports.helper
		module.version = 'changed'
		expect(
			await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'one' }),
		).toEqual({
			status: 'success',
			node,
			ast: { type: 'reference', module: 'tools', export: 'Review', version: 'one' },
		})
		for (const live of [node, helper, callback, contract, module, exports])
			expect(Object.isFrozen(live)).toBe(false)
		expect(loads).toBe(1)
	})

	it('handles own arbitrary export names without inherited availability', async () => {
		const node = createNode()
		const registry = new Registry({
			backends: [
				{
					load: () => ({
						status: 'success',
						version: '__proto__',
						exports: { ['__proto__']: node, constructor: node },
					}),
				},
			],
		})
		for (const name of ['__proto__', 'constructor'])
			expect(
				await registry.resolve({ type: 'reference', module: '__proto__', export: name, version: '__proto__' }),
			).toEqual({
				status: 'success',
				node,
				ast: { type: 'reference', module: '__proto__', export: name, version: '__proto__' },
			})
		validation(
			await registry.resolve({
				type: 'reference',
				module: '__proto__',
				export: 'toString',
				version: '__proto__',
			}),
		)
	})

	it('checks public type combinations without executing invalid calls', () => {
		const typeCheckedOnly = () => {
			const backend: RegistryBackend = { load: () => Promise.resolve({ status: 'not-found' }) }
			const request: BackendLoadRequest = { module: 'tools', version: 'stable' }
			const authored: ReferenceNodeAST = {
				type: 'reference',
				module: 'tools',
				export: 'Review',
				selector: 'stable',
			}
			const prepared: PreparedReferenceNodeAST = {
				type: 'reference',
				module: 'tools',
				export: 'Review',
				version: 'one',
			}
			expectTypeOf<ReturnType<Registry['resolve']>>().toEqualTypeOf<Promise<ResolveResult>>()
			expectTypeOf<Node<string, string>>().toExtend<Node<JSONValue, JSONValue, JSONValue, JSONValue>>()
			expectTypeOf<{ module: string; selector: string; version: string }>().not.toExtend<BackendLoadRequest>()
			expectTypeOf<{
				type: 'reference'
				module: string
				export: string
				selector: string
				version: string
			}>().not.toExtend<ReferenceNodeAST>()
			expectTypeOf<{
				type: 'reference'
				module: string
				export: string
				selector: string
			}>().not.toExtend<PreparedReferenceNodeAST>()
			expectTypeOf<{ status: 'failure'; error: { message: string } }>().not.toExtend<BackendLoadResult>()
			void [backend, request, authored, prepared]
		}
		expectTypeOf(typeCheckedOnly).toBeFunction()
	})

	it('clears shared in-flight work after miss failure throw or rejection', async () => {
		const node = createNode()
		for (const ending of ['miss', 'failure', 'throw', 'reject']) {
			const entered = Promise.withResolvers<void>()
			const gate = Promise.withResolvers<void>()
			let loads = 0
			const registry = new Registry({
				backends: [
					{
						async load(): Promise<BackendLoadResult> {
							loads += 1
							if (loads > 1) return { status: 'success', version: 'one', exports: { Review: node } }
							entered.resolve()
							await gate.promise
							switch (ending) {
								case 'miss':
									return { status: 'not-found' }
								case 'failure':
									return { status: 'failure', error: 'safe failure' }
								case 'throw':
									throw new Error('private diagnostic')
								case 'reject':
									return Promise.reject(new Error('private rejection'))
								default:
									throw new Error('Unsupported test ending')
							}
						},
					},
				],
			})
			const first = registry.resolve({ type: 'reference', module: 'tools', export: 'Review', selector: 'stable' })
			await entered.promise
			const second = registry.resolve({
				type: 'reference',
				module: 'tools',
				export: 'Review',
				selector: 'stable',
			})
			gate.resolve()
			const results = await Promise.all([first, second])
			expect(loads).toBe(1)
			for (const result of results) {
				switch (ending) {
					case 'miss':
						validation(result)
						break
					case 'failure':
						expect(result).toEqual({
							status: 'failure',
							error: { code: 'resolution', message: 'safe failure' },
						})
						break
					case 'throw':
					case 'reject':
						expect(result).toEqual({
							status: 'failure',
							error: { code: 'resolution', message: 'Node resolution failed' },
						})
						break
					default:
						throw new Error('Unsupported test ending')
				}
			}
			expect(
				(await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', selector: 'stable' }))
					.status,
			).toBe('success')
			expect(loads).toBe(2)
		}
	})

	it('contains acquisition getters and synchronous exceptions without fallback', async () => {
		for (const load of [
			() => {
				throw new Error('private diagnostic')
			},
			() => ({
				get status() {
					throw new Error('private status')
				},
			}),
			() => ({
				status: 'success',
				version: 'one',
				get exports() {
					throw new Error('private exports')
				},
			}),
			() => ({
				status: 'success',
				version: 'one',
				exports: {
					get Review() {
						throw new Error('private selected')
					},
				},
			}),
		]) {
			let fallback = 0
			const registry = untypedRegistry(load, [
				{
					load: () => {
						fallback += 1
						return { status: 'not-found' }
					},
				},
			])
			expect(await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' })).toEqual({
				status: 'failure',
				error: { code: 'resolution', message: 'Node resolution failed' },
			})
			expect(fallback).toBe(0)
		}
	})

	it('keeps the first established exact module when separate requests converge', async () => {
		const first = createNode()
		const second = createNode()
		const slowEntered = Promise.withResolvers<void>()
		const slowGate = Promise.withResolvers<void>()
		let loads = 0
		const registry = new Registry({
			backends: [
				{
					async load(request) {
						loads += 1
						if (request.selector === 'slow') {
							slowEntered.resolve()
							await slowGate.promise
							return { status: 'success', version: 'one', exports: { Review: second, LaterOnly: second } }
						}
						return { status: 'success', version: 'one', exports: { Review: first } }
					},
				},
			],
		})
		const slow = registry.resolve({ type: 'reference', module: 'tools', export: 'Review', selector: 'slow' })
		await slowEntered.promise
		const fast = await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'one' })
		expect(fast.status).toBe('success')
		slowGate.resolve()
		expect(await slow).toEqual({
			status: 'success',
			node: first,
			ast: { type: 'reference', module: 'tools', export: 'Review', version: 'one' },
		})
		validation(await registry.resolve({ type: 'reference', module: 'tools', export: 'LaterOnly', version: 'one' }))
		expect(loads).toBe(2)
	})

	it('distinguishes colliding delimiter names and default selector exact kinds', async () => {
		const node = createNode()
		const requests: BackendLoadRequest[] = []
		const entered = Promise.withResolvers<void>()
		const gate = Promise.withResolvers<void>()
		const registry = new Registry({
			backends: [
				{
					async load(request) {
						requests.push(request)
						if (requests.length === 6) entered.resolve()
						await gate.promise
						return { status: 'success', version: request.version ?? 'returned', exports: { Review: node } }
					},
				},
			],
		})
		const identities: BackendLoadRequest[] = [
			{ module: 'a:b', version: 'c' },
			{ module: 'a', version: 'b:c' },
			{ module: 'a', selector: 'b:c' },
			{ module: 'a' },
			{ module: 'a', selector: 'default' },
			{ module: 'a', version: 'default' },
		]
		const pending = identities.map((identity) =>
			registry.resolve({ type: 'reference', export: 'Review', ...identity }),
		)
		await entered.promise
		gate.resolve()
		for (const result of await Promise.all(pending)) expect(result.status).toBe('success')
		expect(requests).toEqual(identities)
		for (const identity of [identities[0], identities[1]]) {
			if (!identity) throw new Error('Missing test identity')
			expect((await registry.resolve({ type: 'reference', export: 'Review', ...identity })).status).toBe(
				'success',
			)
		}
		expect(requests).toHaveLength(6)
	})

	it('accepts arbitrary helper exports without interpreting them as validation failures', async () => {
		const node = createNode()
		const diagnostic = PipeError.root('host diagnostic', 'host value')
		const registry = new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'one', exports: { Review: node, diagnostic } }) }],
		})
		expect((await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' })).status).toBe(
			'success',
		)
		validation(await registry.resolve({ type: 'reference', module: 'tools', export: 'diagnostic', version: 'one' }))
	})

	it('captures each export getter once into the validated module snapshot', async () => {
		const node = createNode()
		let reads = 0
		const registry = new Registry({
			backends: [
				{
					load: () => ({
						status: 'success',
						version: 'one',
						exports: {
							get Review() {
								reads += 1
								return reads === 1 ? node : null
							},
						},
					}),
				},
			],
		})
		expect(await registry.resolve({ type: 'reference', module: 'tools', export: 'Review' })).toEqual({
			status: 'success',
			node,
			ast: { type: 'reference', module: 'tools', export: 'Review', version: 'one' },
		})
		expect(reads).toBe(1)
	})
	it('retains validated modules after selected non-Node exports fail', async () => {
		const node = createNode()
		let loads = 0
		const registry = new Registry({
			backends: [
				{
					load: () => {
						loads += 1
						return { status: 'success', version: 'one', exports: { Review: node, Helper: null } }
					},
				},
			],
		})
		validation(await registry.resolve({ type: 'reference', module: 'tools', export: 'Helper' }))
		expect(
			await registry.resolve({ type: 'reference', module: 'tools', export: 'Review', version: 'one' }),
		).toEqual({
			status: 'success',
			node,
			ast: { type: 'reference', module: 'tools', export: 'Review', version: 'one' },
		})
		expect(loads).toBe(1)
	})

	it('collects ordinary reference sibling diagnostics with native values', async () => {
		const error = validation(
			await new Registry({ backends: [] }).resolve({ type: 'reference', module: '', export: ' ' }),
		)
		expect(error.messages).toContainEqual({ message: 'must not be blank', path: 'module', value: '' })
		expect(error.messages).toContainEqual({ message: 'must not be blank', path: 'export', value: ' ' })
	})

	it('shares concurrent exact and default requests without creating default aliases', async () => {
		for (const exact of [false, true]) {
			const node = createNode()
			const entered = Promise.withResolvers<void>()
			const gate = Promise.withResolvers<void>()
			let loads = 0
			const registry = new Registry({
				backends: [
					{
						async load() {
							loads += 1
							entered.resolve()
							await gate.promise
							return { status: 'success', version: 'one', exports: { Review: node } }
						},
					},
				],
			})
			const ast = { type: 'reference', module: 'tools', export: 'Review', ...(exact ? { version: 'one' } : {}) }
			const first = registry.resolve(ast)
			await entered.promise
			const second = registry.resolve(ast)
			gate.resolve()
			for (const result of await Promise.all([first, second])) expect(result.status).toBe('success')
			expect(loads).toBe(1)
			await registry.resolve(ast)
			expect(loads).toBe(exact ? 1 : 2)
		}
	})
})
