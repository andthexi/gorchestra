import { s } from '@gorchestra/schema-language'
import { expect, it, vi } from 'vitest'

import { Node } from '../node/index.js'
import type { NodeReference, PinnedNodeReference } from '../protocol/index.js'
import { Source } from '../source/index.js'
import type { NodeMetadata, PackageMetadata, PackageVersionMetadata, SourceResult } from '../source/index.js'
import { NodeResolver } from './index.js'

function deferred<Value>() {
	let resolve!: (value: Value) => void
	let reject!: (reason: unknown) => void
	const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise
		reject = rejectPromise
	})
	return { promise, resolve, reject }
}

class CallbackSource extends Source {
	readonly #select: Source['getVersion']
	readonly #acquire: Source['getNode']

	constructor(select: Source['getVersion'], acquire: Source['getNode']) {
		super()
		this.#select = select
		this.#acquire = acquire
	}

	listPackages(): Promise<SourceResult<PackageMetadata[], never>> {
		return Promise.resolve({ status: 'success', value: [] })
	}

	getPackage(): Promise<SourceResult<PackageMetadata, 'package'>> {
		return Promise.resolve({ status: 'failure', error: 'unused metadata lookup' })
	}

	listVersions(): Promise<SourceResult<PackageVersionMetadata[], 'package'>> {
		return Promise.resolve({ status: 'failure', error: 'unused metadata lookup' })
	}

	getVersion(packageId: string, selector?: string) {
		return selector === undefined ? this.#select(packageId) : this.#select(packageId, selector)
	}

	listNodes(): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>> {
		return Promise.resolve({ status: 'failure', error: 'unused metadata lookup' })
	}

	getNode(packageId: string, version: string, nodeName: string) {
		return this.#acquire(packageId, version, nodeName)
	}
}

function sourceWith(select: Source['getVersion'], acquire: Source['getNode']): Source {
	return new CallbackSource(select, acquire)
}

function nodeWith(value: string) {
	return Node.from({ output: s.string(), run: () => ({ status: 'success', value }) })
}

it('shares one overlapping exact Node acquisition and caches it for resolve and load', async () => {
	const node = nodeWith('entry')
	const gate = deferred<SourceResult<ReturnType<typeof nodeWith>, 'package' | 'version' | 'node'>>()
	const selections: [string, string | undefined][] = []
	const acquire = vi.fn((_packageId: string, _version: string, _nodeName: string) => gate.promise)
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith((packageId, selector) => {
				selections.push([packageId, selector])
				return Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } })
			}, acquire),
		},
	})

	const firstRequest = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' })
	const secondRequest = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' })
	const pinnedRequest = resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })
	for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
	expect(selections).toEqual([
		['pkg', 'stable'],
		['pkg', 'stable'],
	])
	expect(acquire).toHaveBeenCalledExactlyOnceWith('pkg', 'v1', 'entry')
	gate.resolve({ status: 'success', value: node })
	const [first, second, pinned] = await Promise.all([firstRequest, secondRequest, pinnedRequest])
	expect(first).toMatchObject({ status: 'success', node, reference: { version: 'v1' } })
	expect(second).toMatchObject({ status: 'success', node, reference: { version: 'v1' } })
	expect(pinned).toEqual({ status: 'success', node })
	if (first.status !== 'success' || second.status !== 'success') throw new Error('Expected resolved Nodes')
	expect(first.node).toBe(second.node)

	expect(await resolver.load(first.reference)).toEqual({ status: 'success', node })
	expect(
		await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' }),
	).toMatchObject({
		status: 'success',
		node,
	})
	expect(selections).toHaveLength(3)
	expect(acquire).toHaveBeenCalledExactlyOnceWith('pkg', 'v1', 'entry')
})

it('keeps caller pins independent from each other and the exact Node cache', async () => {
	const node = nodeWith('entry')
	const acquire = vi.fn(() => Promise.resolve({ status: 'success' as const, value: node }))
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } }),
				acquire,
			),
		},
	})
	const reference = { source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' }
	const first = await resolver.resolve(reference)
	const second = await resolver.resolve(reference)
	if (first.status !== 'success' || second.status !== 'success') throw new Error('Expected pinned Node results')

	first.reference.package = 'caller-mutated'
	expect(second.reference).toEqual({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })
	expect(await resolver.load(second.reference)).toEqual({ status: 'success', node })
	expect(await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'success',
		node,
	})
	expect(acquire).toHaveBeenCalledExactlyOnceWith('pkg', 'v1', 'entry')
})

it('selects a moving version while preserving an earlier exact pin', async () => {
	const firstNode = nodeWith('first')
	const newerNode = nodeWith('newer')
	const versions = ['v1', 'v2']
	const selections = vi.fn(() =>
		Promise.resolve({ status: 'success' as const, value: { version: versions.shift()!, description: '' } }),
	)
	const acquisitions: string[] = []
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(selections, (_packageId, version) => {
				acquisitions.push(version)
				return Promise.resolve({ status: 'success', value: version === 'v1' ? firstNode : newerNode })
			}),
		},
	})
	const request = { source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' }
	const first = await resolver.resolve(request)
	const newer = await resolver.resolve(request)
	if (first.status !== 'success' || newer.status !== 'success') throw new Error('Expected selected Nodes')

	expect(first.reference.version).toBe('v1')
	expect(newer.reference.version).toBe('v2')
	expect(newer.node).toBe(newerNode)
	expect(await resolver.load(first.reference)).toEqual({ status: 'success', node: firstNode })
	expect(acquisitions).toEqual(['v1', 'v2'])
	expect(selections).toHaveBeenCalledTimes(2)
})

it('isolates cache entries by source, package, exact version, and Node name', async () => {
	const acquisitions: [string, string, string, string][] = []
	const nodes = new Map<string, ReturnType<typeof nodeWith>>()
	const gates = new Map<
		string,
		ReturnType<typeof deferred<SourceResult<ReturnType<typeof nodeWith>, 'package' | 'version' | 'node'>>>
	>()
	const makeSource = (sourceId: string): Source =>
		sourceWith(
			(_packageId, selector) =>
				Promise.resolve({
					status: 'success',
					value: { version: selector === 'preview' ? 'v2' : 'v1', description: '' },
				}),
			(packageId, version, nodeName) => {
				const key = JSON.stringify([sourceId, packageId, version, nodeName])
				acquisitions.push([sourceId, packageId, version, nodeName])
				let node = nodes.get(key)
				if (!node) {
					node = nodeWith(key)
					nodes.set(key, node)
				}
				const gate = deferred<SourceResult<ReturnType<typeof nodeWith>, 'package' | 'version' | 'node'>>()
				gates.set(key, gate)
				return gate.promise
			},
		)
	const resolver = new NodeResolver({ sources: { catalog: makeSource('catalog'), mirror: makeSource('mirror') } })

	const requests = [
		{ source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' },
		{ source: 'catalog', package: 'pkg', node: 'other', selector: 'stable' },
		{ source: 'catalog', package: 'other', node: 'entry', selector: 'stable' },
		{ source: 'catalog', package: 'pkg', node: 'entry', selector: 'preview' },
		{ source: 'mirror', package: 'pkg', node: 'entry', selector: 'stable' },
	] as const
	const pending = requests.map((request) => resolver.resolve(request))
	for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
	expect(acquisitions).toHaveLength(5)
	for (const [source, packageId, version, nodeName] of acquisitions) {
		const gate = gates.get(JSON.stringify([source, packageId, version, nodeName]))
		if (!gate) throw new Error('Expected acquisition gate')
		gate.resolve({ status: 'success', value: nodes.get(JSON.stringify([source, packageId, version, nodeName]))! })
	}
	const results = await Promise.all(pending)
	for (const [index, request] of requests.entries()) {
		const result = results[index]
		if (!result || result.status !== 'success') throw new Error('Expected an acquired Node')
		expect(result.node).toBe(
			nodes.get(
				JSON.stringify([
					request.source,
					request.package,
					request.selector === 'preview' ? 'v2' : 'v1',
					request.node,
				]),
			),
		)
	}
	expect(acquisitions).toEqual([
		['catalog', 'pkg', 'v1', 'entry'],
		['catalog', 'pkg', 'v1', 'other'],
		['catalog', 'other', 'v1', 'entry'],
		['catalog', 'pkg', 'v2', 'entry'],
		['mirror', 'pkg', 'v1', 'entry'],
	])

	for (const request of requests) await resolver.resolve(request)
	expect(acquisitions).toHaveLength(5)

	await resolver.resolve(requests[0])
	expect(acquisitions).toHaveLength(5)
})

it('does not let missing or failed Nodes poison another export in the same Package', async () => {
	const entry = nodeWith('entry')
	const acquire = vi.fn((_packageId: string, _version: string, nodeName: string) => {
		if (nodeName === 'missing') return Promise.resolve({ status: 'not-found' as const, target: 'node' as const })
		if (nodeName === 'failed')
			return Promise.resolve({ status: 'failure' as const, error: 'temporary Node failure' })
		return Promise.resolve({ status: 'success' as const, value: entry })
	})
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } }),
				acquire,
			),
		},
	})

	for (let attempt = 0; attempt < 2; attempt += 1) {
		expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'missing' })).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'node' },
		})
		expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'failed' })).toEqual({
			status: 'failure',
			error: { code: 'acquisition', message: 'temporary Node failure' },
		})
	}
	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toMatchObject({
		status: 'success',
		node: entry,
	})
	expect(await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'success',
		node: entry,
	})
	expect(acquire.mock.calls.map(([, , nodeName]) => nodeName)).toEqual([
		'missing',
		'failed',
		'missing',
		'failed',
		'entry',
	])
})

it('retries every unsuccessful or invalid exact acquisition and caches only the valid Node', async () => {
	const node = nodeWith('retried')
	const scenarios = [
		{
			first: { status: 'not-found', target: 'package' },
			error: { code: 'not-found', target: 'package' },
		},
		{
			name: 'version absence',
			first: { status: 'not-found', target: 'version' },
			error: { code: 'not-found', target: 'version' },
		},
		{
			name: 'Node absence',
			first: { status: 'not-found', target: 'node' },
			error: { code: 'not-found', target: 'node' },
		},
		{
			name: 'Source failure',
			first: { status: 'failure', error: 'safe provider detail' },
			error: { code: 'acquisition', message: 'safe provider detail' },
		},
		{
			name: 'malformed Node',
			first: { status: 'success', value: 'not a Node' },
			error: { code: 'acquisition', message: 'Invalid Node acquisition' },
		},
		{
			name: 'wrong target',
			first: { status: 'not-found', target: 'selector' },
			error: { code: 'acquisition', message: 'Invalid Node acquisition' },
		},
		{
			name: 'rejected acquisition',
			first: new Error('private provider detail'),
			error: { code: 'acquisition', message: 'Node acquisition failed' },
		},
	] as const

	for (const scenario of scenarios) {
		let attempts = 0
		const acquire = vi.fn((_packageId: string, _version: string, _nodeName: string) => {
			attempts += 1
			if (attempts > 1) return Promise.resolve({ status: 'success' as const, value: node })
			if (scenario.first instanceof Error) return Promise.reject(scenario.first)
			return Promise.resolve(scenario.first as never)
		})
		const select = vi.fn(() =>
			Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } } as const),
		)
		const source = sourceWith(select, acquire)
		const resolver = new NodeResolver({ sources: { catalog: source } })

		const first = await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
		expect(first).toEqual({ status: 'failure', error: scenario.error })
		expect(await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
			status: 'success',
			node,
		})
		expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toMatchObject({
			status: 'success',
			node,
		})
		expect(acquire).toHaveBeenCalledTimes(2)
		expect(select).toHaveBeenCalledTimes(2)
		attempts = 0
		const pinned = new NodeResolver({ sources: { catalog: source } })
		expect(await pinned.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
			status: 'failure',
			error: scenario.error,
		})
		expect(select).toHaveBeenCalledTimes(2)
	}
})

it('preserves the Source receiver, exact identifiers, selector, and pinned version', async () => {
	const node = nodeWith('exact')
	class CatalogSource extends Source {
		readonly calls: unknown[][] = []

		listPackages(): Promise<SourceResult<PackageMetadata[], never>> {
			return Promise.resolve({ status: 'success', value: [] })
		}
		getPackage(): Promise<SourceResult<PackageMetadata, 'package'>> {
			return Promise.resolve({ status: 'failure', error: 'unused' })
		}
		listVersions(): Promise<SourceResult<PackageVersionMetadata[], 'package'>> {
			return Promise.resolve({ status: 'failure', error: 'unused' })
		}
		getVersion(packageId: string, selector?: string) {
			this.calls.push(['version', packageId, selector])
			return Promise.resolve({
				status: 'success' as const,
				value: { version: 'opaque@release/7', description: '' },
			})
		}
		listNodes(): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>> {
			return Promise.resolve({ status: 'failure', error: 'unused' })
		}
		getNode(packageId: string, version: string, nodeName: string) {
			this.calls.push(['node', packageId, version, nodeName])
			return Promise.resolve({ status: 'success' as const, value: node })
		}
	}
	const source = new CatalogSource()
	const resolver = new NodeResolver({ sources: { ' catalog ': source } })
	const selected = await resolver.resolve({
		source: ' catalog ',
		package: ' package ',
		node: ' entry ',
		selector: ' stable ',
	})
	expect(selected).toMatchObject({
		status: 'success',
		node,
		reference: { source: ' catalog ', package: ' package ', node: ' entry ', version: 'opaque@release/7' },
	})
	if (selected.status !== 'success') throw new Error('Expected selected Node')
	expect(await resolver.load(selected.reference)).toEqual({ status: 'success', node })
	expect(source.calls).toEqual([
		['version', ' package ', ' stable '],
		['node', ' package ', 'opaque@release/7', ' entry '],
	])
})

it('rejects inherited source and Node keys before they can be acquired', async () => {
	const select = vi.fn(() =>
		Promise.resolve({ status: 'success' as const, value: { version: 'v1', description: '' } }),
	)
	const acquire = vi.fn((_packageId: string, _version: string, _nodeName: string) =>
		Promise.resolve({ status: 'not-found' as const, target: 'node' as const }),
	)
	const source = sourceWith(select, acquire)
	const sources = Object.create({ inherited: source }) as Record<string, Source>
	const resolver = new NodeResolver({ sources })

	expect(await resolver.resolve({ source: 'inherited', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'source' },
	})
	expect(select).not.toHaveBeenCalled()
	expect(acquire).not.toHaveBeenCalled()

	const ownSource = sourceWith(select, (_packageId, _version, nodeName) => {
		const entry = nodeWith('own')
		return Promise.resolve(
			Object.hasOwn({ entry }, nodeName)
				? { status: 'success' as const, value: entry }
				: { status: 'not-found' as const, target: 'node' as const },
		)
	})
	const ownResolver = new NodeResolver({ sources: { catalog: ownSource } })
	for (const nodeName of ['toString', 'constructor']) {
		expect(await ownResolver.resolve({ source: 'catalog', package: 'pkg', node: nodeName })).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'node' },
		})
		expect(await ownResolver.load({ source: 'catalog', package: 'pkg', node: nodeName, version: 'v1' })).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'node' },
		})
	}
})

it('validates typed reference identifiers without normalizing or structurally checking references', async () => {
	const node = nodeWith('entry')
	const select = vi.fn((_packageId: string, _selector?: string) =>
		Promise.resolve({ status: 'success' as const, value: { version: ' opaque@release/7 ', description: '' } }),
	)
	const acquire = vi.fn((_packageId: string, _version: string, _nodeName: string) =>
		Promise.resolve({ status: 'success' as const, value: node }),
	)
	const resolver = new NodeResolver({ sources: { ' catalog ': sourceWith(select, acquire) } })

	const invalidReference = await resolver.resolve({ source: ' ', package: '	', node: '', selector: '  ' })
	const invalidPinnedReference = await resolver.load({
		source: ' catalog ',
		package: '',
		node: '  ',
		version: '\n',
	})
	expect(invalidReference).toEqual({
		status: 'failure',
		error: {
			code: 'validation',
			messages: [
				{ message: 'Must not be blank', path: 'source' },
				{ message: 'Must not be blank', path: 'package' },
				{ message: 'Must not be blank', path: 'node' },
				{ message: 'Must not be blank', path: 'selector' },
			],
		},
	})
	expect(invalidPinnedReference).toEqual({
		status: 'failure',
		error: {
			code: 'validation',
			messages: [
				{ message: 'Must not be blank', path: 'package' },
				{ message: 'Must not be blank', path: 'node' },
				{ message: 'Must not be blank', path: 'version' },
			],
		},
	})
	expect(select).not.toHaveBeenCalled()
	expect(acquire).not.toHaveBeenCalled()

	const reference = Object.assign(Object.create({ inherited: true }), {
		source: ' catalog ',
		package: ' package ',
		node: ' entry ',
		selector: undefined,
		extra: true,
	}) as NodeReference
	const resolved = await resolver.resolve(reference)
	expect(resolved).toEqual({
		status: 'success',
		node,
		reference: {
			source: ' catalog ',
			package: ' package ',
			node: ' entry ',
			version: ' opaque@release/7 ',
		},
	})

	const pinnedReference = Object.assign(Object.create({ inherited: true }), {
		source: ' catalog ',
		package: ' package ',
		node: ' entry ',
		version: ' pinned version ',
		extra: true,
	}) as PinnedNodeReference
	expect(await resolver.load(pinnedReference)).toEqual({ status: 'success', node })
	expect(select).toHaveBeenCalledExactlyOnceWith(' package ')
	expect(acquire.mock.calls).toEqual([
		[' package ', ' opaque@release/7 ', ' entry '],
		[' package ', ' pinned version ', ' entry '],
	])
})

it('projects native scalar validation messages and paths without rejected values', async () => {
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => Promise.resolve({ status: 'not-found', target: 'package' }),
				() => Promise.resolve({ status: 'not-found', target: 'node' }),
			),
		},
	})
	const rejectedSource = { privateValue: 'source-secret' }
	const rejectedPackage = { privateValue: 'package-secret' }
	const rejectedVersion = { privateValue: 'version-secret' }
	const invalidSource = await resolver.resolve({ source: rejectedSource, package: 'pkg', node: 'entry' } as never)
	const invalidPackage = await resolver.resolve({
		source: 'catalog',
		package: rejectedPackage,
		node: 'entry',
	} as never)
	const invalidVersion = await resolver.load({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		version: rejectedVersion,
	} as never)

	expect(invalidSource).toEqual({
		status: 'failure',
		error: { code: 'validation', messages: [{ message: 'is not a string', path: 'source' }] },
	})
	expect(invalidPackage).toEqual({
		status: 'failure',
		error: { code: 'validation', messages: [{ message: 'is not a string', path: 'package' }] },
	})
	expect(invalidVersion).toEqual({
		status: 'failure',
		error: { code: 'validation', messages: [{ message: 'is not a string', path: 'version' }] },
	})
	for (const [result, secret] of [
		[invalidSource, 'source-secret'],
		[invalidPackage, 'package-secret'],
		[invalidVersion, 'version-secret'],
	] as const) {
		expect(JSON.stringify(result)).not.toContain(secret)
	}
})

it('rejects natively invalid Node acquisitions, clears inflight state, retries, and caches the valid Node', async () => {
	let nodeEffects = 0
	const observed = s.string()
	const originalValidate = observed.validate
	observed.validate = (value) => {
		nodeEffects += 1
		return originalValidate(value)
	}
	const node = Node.from({
		input: observed,
		output: observed,
		run: () => {
			nodeEffects += 1
			return { status: 'success', value: 'unused' }
		},
	})
	const malformed: unknown = {}
	let attempts = 0
	const gate = deferred<SourceResult<ReturnType<typeof nodeWith>, 'package' | 'version' | 'node'>>()
	const acquire = vi.fn(() => {
		attempts += 1
		if (attempts === 1) return gate.promise
		return Promise.resolve({ status: 'success' as const, value: node })
	})
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } }),
				acquire,
			),
		},
	})
	const reference = { source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' }

	const firstRequest = resolver.load(reference)
	const overlappingRequest = resolver.load(reference)
	for (let turn = 0; turn < 3; turn += 1) await Promise.resolve()
	expect(acquire).toHaveBeenCalledExactlyOnceWith('pkg', 'v1', 'entry')
	gate.resolve({ status: 'success', value: malformed as ReturnType<typeof nodeWith> })
	expect(await firstRequest).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Node acquisition' },
	})
	expect(await overlappingRequest).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Node acquisition' },
	})
	expect(nodeEffects).toBe(0)
	expect(await resolver.load(reference)).toEqual({ status: 'success', node })
	expect(await resolver.load(reference)).toEqual({ status: 'success', node })
	expect(acquire).toHaveBeenCalledTimes(2)
	expect(nodeEffects).toBe(0)
})

it('maps version-selection not-found, failure, rejection, and malformed results safely', async () => {
	const outcomes = [
		[
			{ status: 'not-found', target: 'package' },
			{ code: 'not-found', target: 'package' },
		],
		[
			{ status: 'not-found', target: 'version' },
			{ code: 'not-found', target: 'version' },
		],
		[
			{ status: 'failure', error: 'selection unavailable' },
			{ code: 'acquisition', message: 'selection unavailable' },
		],
		[new Error('private selection detail'), { code: 'acquisition', message: 'Package version selection failed' }],
		[
			{ status: 'not-found', target: 'node' },
			{ code: 'acquisition', message: 'Invalid Package version selection' },
		],
		[
			{ status: 'success', value: { version: ' ', description: '' } },
			{ code: 'acquisition', message: 'Invalid Package version selection' },
		],
	] as const

	for (const [outcome, error] of outcomes) {
		const resolver = new NodeResolver({
			sources: {
				catalog: sourceWith(
					() => {
						if (outcome instanceof Error) return Promise.reject(outcome)
						return Promise.resolve(outcome as never)
					},
					() => Promise.resolve({ status: 'not-found', target: 'node' }),
				),
			},
		})
		expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toEqual({
			status: 'failure',
			error,
		})
	}
})
