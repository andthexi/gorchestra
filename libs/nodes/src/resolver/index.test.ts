import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import { Node, NodeResolver, Source } from '@gorchestra/nodes'
import type { SourceLoadResult, SourceResolveResult } from '@gorchestra/nodes'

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
	constructor(
		private readonly select: Source['resolve'],
		private readonly acquire: Source['load'],
	) {
		super()
	}

	resolve(packageId: string, selector?: string) {
		return selector === undefined ? this.select(packageId) : this.select(packageId, selector)
	}

	load(packageId: string, version: string) {
		return this.acquire(packageId, version)
	}
}

function sourceWith(resolve: Source['resolve'], load: Source['load']): Source {
	return new CallbackSource(resolve, load)
}

it('shares overlapping exact loads across exports and returns independent results and mappings', async () => {
	const first = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'first' }) })
	const second = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'second' }) })
	const exports = { first, second }
	const gate = deferred<SourceLoadResult>()
	let releaseSource: Promise<SourceLoadResult> | undefined
	const load = vi.fn((_packageId: string, _version: string) => {
		releaseSource = gate.promise
		return gate.promise
	})
	const source = sourceWith(() => ({ status: 'success', version: 'v1' }), load)
	const resolver = new NodeResolver({ sources: { catalog: source } })
	const firstRequest = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'first' })
	const secondRequest = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'second' })

	await Promise.resolve()
	expect(load).toHaveBeenCalledExactlyOnceWith('pkg', 'v1')
	expect(releaseSource).toBe(gate.promise)
	gate.resolve({ status: 'success', package: { version: 'v1', nodes: exports } })
	const [firstResult, secondResult] = await Promise.all([firstRequest, secondRequest])

	expect(firstResult).toEqual({
		status: 'success',
		node: first,
		reference: { source: 'catalog', package: 'pkg', node: 'first', version: 'v1' },
	})
	expect(secondResult).toEqual({
		status: 'success',
		node: second,
		reference: { source: 'catalog', package: 'pkg', node: 'second', version: 'v1' },
	})
	if (firstResult.status !== 'success' || secondResult.status !== 'success') throw new Error('Expected both exports')
	firstResult.reference.package = 'caller-mutated'
	secondResult.reference.node = 'caller-mutated'
	expect(firstResult.reference.node).toBe('first')
	expect(secondResult.reference.package).toBe('pkg')
	exports.first = second
	exports.second = first
	const cachedFirst = await resolver.load({ source: 'catalog', package: 'pkg', node: 'first', version: 'v1' })
	const cachedSecond = await resolver.load({ source: 'catalog', package: 'pkg', node: 'second', version: 'v1' })
	expect(cachedFirst).toEqual({ status: 'success', node: first })
	expect(cachedSecond).toEqual({ status: 'success', node: second })
	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'toString' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'node' },
	})
	expect(await resolver.load({ source: 'catalog', package: 'pkg', node: 'constructor', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'node' },
	})
	expect(load).toHaveBeenCalledExactlyOnceWith('pkg', 'v1')
})

it('keeps source, package, and version identities isolated during overlap', async () => {
	const catalogNode = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'catalog' }) })
	const mirrorNode = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'mirror' }) })
	const otherPackageNode = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'other' }) })
	const [catalogGate, mirrorGate, packageGate] = [
		deferred<SourceLoadResult>(),
		deferred<SourceLoadResult>(),
		deferred<SourceLoadResult>(),
	]
	const calls: string[] = []
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				(packageId) => {
					calls.push(`catalog:${packageId}`)
					return packageId === 'pkg' ? catalogGate.promise : packageGate.promise
				},
			),
			mirror: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				(_packageId, version) => {
					calls.push(`mirror:${version}`)
					return mirrorGate.promise
				},
			),
		},
	})
	const catalogRequest = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
	const mirrorRequest = resolver.resolve({ source: 'mirror', package: 'pkg', node: 'entry' })
	const otherPackageRequest = resolver.resolve({ source: 'catalog', package: 'other', node: 'entry' })
	await Promise.resolve()
	expect(calls).toEqual(['catalog:pkg', 'mirror:v1', 'catalog:other'])
	catalogGate.resolve({ status: 'success', package: { version: 'v1', nodes: { entry: catalogNode } } })
	mirrorGate.resolve({ status: 'success', package: { version: 'v1', nodes: { entry: mirrorNode } } })
	packageGate.resolve({ status: 'success', package: { version: 'v1', nodes: { entry: otherPackageNode } } })
	const [catalog, mirror, otherPackage] = await Promise.all([catalogRequest, mirrorRequest, otherPackageRequest])
	expect(catalog).toMatchObject({
		status: 'success',
		node: catalogNode,
		reference: { source: 'catalog', package: 'pkg' },
	})
	expect(mirror).toMatchObject({
		status: 'success',
		node: mirrorNode,
		reference: { source: 'mirror', package: 'pkg' },
	})
	expect(otherPackage).toMatchObject({
		status: 'success',
		node: otherPackageNode,
		reference: { source: 'catalog', package: 'other' },
	})
})

it('resolves changing versions on every call and exact-loads the earlier pinned version', async () => {
	const expectedNode = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'expected' }) })
	const wrongNode = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'wrong' }) })
	const versions = ['v1', 'v2']
	let versionIndex = 0
	const loads: string[] = []
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'success', version: versions[versionIndex++]! }),
				(_packageId, version) => {
					loads.push(version)
					return {
						status: 'success',
						package: { version, nodes: { entry: version === 'v1' ? expectedNode : wrongNode } },
					}
				},
			),
		},
	})
	const first = await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' })
	const second = await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' })
	const pinnedFirst = await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })
	expect(first).toEqual({
		status: 'success',
		node: expectedNode,
		reference: { source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' },
	})
	expect(second).toEqual({
		status: 'success',
		node: wrongNode,
		reference: { source: 'catalog', package: 'pkg', node: 'entry', version: 'v2' },
	})
	expect(pinnedFirst).toEqual({ status: 'success', node: expectedNode })
	expect(loads).toEqual(['v1', 'v2'])
})

it('uses the selected Source class receiver and a copied config registry', async () => {
	class CatalogSource extends Source {
		private readonly version = 'v1'
		private readonly node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'catalog' }) })
		resolve(): SourceResolveResult {
			return { status: 'success', version: this.version }
		}
		load(_packageId: string, version: string): SourceLoadResult {
			return version === this.version
				? { status: 'success', package: { version, nodes: { entry: this.node } } }
				: { status: 'not-found' }
		}
	}
	const sources = { catalog: new CatalogSource() }
	const resolver = new NodeResolver({ sources })
	sources.catalog = new CatalogSource()
	const selected = await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
	expect(selected).toMatchObject({ status: 'success', reference: { version: 'v1' } })
	if (selected.status !== 'success') throw new Error('Expected class Source selection')
	expect(
		await selected.node.run({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		}),
	).toEqual({ status: 'success', value: 'catalog' })
})

it('accepts synchronous and asynchronous Source implementations', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'entry' }) })
	class MixedSource extends Source {
		resolve() {
			return Promise.resolve({ status: 'success' as const, version: 'v1' })
		}

		load(_packageId: string, version: string): SourceLoadResult {
			return { status: 'success', package: { version, nodes: { entry: node } } }
		}
	}
	const resolver = new NodeResolver({ sources: { catalog: new MixedSource() } })

	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toMatchObject({
		status: 'success',
		node,
		reference: { version: 'v1' },
	})
})

it('projects actual scalar Pipe messages and paths without exposing rejected values', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'unused' }) })
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				() => ({ status: 'success', package: { version: 'v1', nodes: { entry: node } } }),
			),
		},
	})
	const invalidSource = await resolver.resolve({ source: 42, package: 'pkg', node: 'entry' } as never)
	const invalidPackageId = await resolver.resolve({ source: 'catalog', package: 42, node: 'entry' } as never)
	const invalidVersion = await resolver.load({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		version: 42,
	} as never)
	expect(invalidSource).toEqual({
		status: 'failure',
		error: { code: 'validation', messages: [{ message: 'is not a string', path: 'source' }] },
	})
	expect(invalidPackageId).toEqual({
		status: 'failure',
		error: { code: 'validation', messages: [{ message: 'is not a string', path: 'package' }] },
	})
	expect(invalidVersion).toEqual({
		status: 'failure',
		error: { code: 'validation', messages: [{ message: 'is not a string', path: 'version' }] },
	})
})

it('releases rejected loads for retry and reads back successful retry through resolve and load', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'retried' }) })
	const rejected = deferred<SourceLoadResult>()
	const retry = deferred<SourceLoadResult>()
	let call = 0
	const load = vi.fn((_packageId: string, _version: string) => (++call === 1 ? rejected.promise : retry.promise))
	const resolver = new NodeResolver({
		sources: { catalog: sourceWith(() => ({ status: 'success', version: 'v1' }), load) },
	})
	const failedFirst = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
	const failedSecond = resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })
	await Promise.resolve()
	expect(load).toHaveBeenCalledExactlyOnceWith('pkg', 'v1')
	rejected.reject(new Error('secret provider detail'))
	const [failureA, failureB] = await Promise.all([failedFirst, failedSecond])
	expect(failureA).toEqual({ status: 'failure', error: { code: 'acquisition', message: 'Package load failed' } })
	expect(failureB).toEqual({ status: 'failure', error: { code: 'acquisition', message: 'Package load failed' } })
	const retryRequest = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
	const retryPinned = resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })
	await Promise.resolve()
	expect(load).toHaveBeenCalledTimes(2)
	retry.resolve({ status: 'success', package: { version: 'v1', nodes: { entry: node } } })
	const [retried, pinned] = await Promise.all([retryRequest, retryPinned])
	expect(retried).toMatchObject({ status: 'success', node, reference: { version: 'v1' } })
	expect(pinned).toEqual({ status: 'success', node })
})

it('releases not-found loads so a later exact acquisition can retry successfully', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'found' }) })
	const missing = deferred<SourceLoadResult>()
	const retry = deferred<SourceLoadResult>()
	let call = 0
	const load = vi.fn((_packageId: string, _version: string) => (++call === 1 ? missing.promise : retry.promise))
	const resolver = new NodeResolver({
		sources: { catalog: sourceWith(() => ({ status: 'success', version: 'v1' }), load) },
	})
	const first = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
	const second = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
	await Promise.resolve()
	expect(load).toHaveBeenCalledExactlyOnceWith('pkg', 'v1')
	missing.resolve({ status: 'not-found' })
	const [missingA, missingB] = await Promise.all([first, second])
	expect(missingA).toEqual({ status: 'failure', error: { code: 'not-found', target: 'package' } })
	expect(missingB).toEqual({ status: 'failure', error: { code: 'not-found', target: 'package' } })
	const retryRequest = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
	await Promise.resolve()
	expect(load).toHaveBeenCalledTimes(2)
	retry.resolve({ status: 'success', package: { version: 'v1', nodes: { entry: node } } })
	expect(await retryRequest).toMatchObject({ status: 'success', node, reference: { version: 'v1' } })
	const cached = await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })
	expect(cached).toEqual({ status: 'success', node })
	expect(load).toHaveBeenCalledTimes(2)
})

it('keeps same-source Package loads isolated by selected version during overlap', async () => {
	const v1Node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'v1' }) })
	const v2Node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'v2' }) })
	const v1Gate = deferred<SourceLoadResult>()
	const v2Gate = deferred<SourceLoadResult>()
	const load = vi.fn((_packageId: string, version: string) => (version === 'v1' ? v1Gate.promise : v2Gate.promise))
	const source = sourceWith(
		(_packageId, selector) => ({ status: 'success', version: selector === 'stable' ? 'v1' : 'v2' }),
		load,
	)
	const resolver = new NodeResolver({ sources: { catalog: source } })
	const v1Request = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: 'stable' })
	const v2Request = resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: 'preview' })

	await Promise.resolve()
	expect(load.mock.calls).toEqual([
		['pkg', 'v1'],
		['pkg', 'v2'],
	])
	v1Gate.resolve({ status: 'success', package: { version: 'v1', nodes: { entry: v1Node } } })
	v2Gate.resolve({ status: 'success', package: { version: 'v2', nodes: { entry: v2Node } } })
	const [v1Result, v2Result] = await Promise.all([v1Request, v2Request])
	expect(v1Result).toMatchObject({ status: 'success', node: v1Node, reference: { version: 'v1' } })
	expect(v2Result).toMatchObject({ status: 'success', node: v2Node, reference: { version: 'v2' } })
	expect(await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'success',
		node: v1Node,
	})
	expect(await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v2' })).toEqual({
		status: 'success',
		node: v2Node,
	})
	expect(load).toHaveBeenCalledTimes(2)
})

it('captures reference identity before awaiting Source selection', async () => {
	const selection = deferred<SourceResolveResult>()
	const packageResult = deferred<SourceLoadResult>()
	const selectedNode = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'selected' }) })
	const selectionCalls: [string, string | undefined][] = []
	const loadCalls: [string, string][] = []
	const originalSource = sourceWith(
		(packageId, selector) => {
			selectionCalls.push([packageId, selector])
			return selection.promise
		},
		(packageId, version) => {
			loadCalls.push([packageId, version])
			return packageResult.promise
		},
	)
	const replacementResolve = vi.fn(() => ({ status: 'success' as const, version: 'replacement' }))
	const replacementLoad = vi.fn(() => ({ status: 'not-found' as const }))
	const replacementSource = sourceWith(replacementResolve, replacementLoad)
	const sources = { catalog: originalSource }
	const resolver = new NodeResolver({ sources })
	const reference = { source: 'catalog', package: 'pkg', node: 'entry', selector: ' stable ' }
	const pending = resolver.resolve(reference)

	reference.source = 'replacement'
	reference.package = 'mutated-package'
	reference.node = 'mutated-node'
	reference.selector = 'mutated-selector'
	sources.catalog = replacementSource
	selection.resolve({ status: 'success', version: 'v1' })
	await Promise.resolve()
	expect(selectionCalls).toEqual([['pkg', ' stable ']])
	expect(loadCalls).toEqual([['pkg', 'v1']])
	packageResult.resolve({ status: 'success', package: { version: 'v1', nodes: { entry: selectedNode } } })

	expect(await pending).toEqual({
		status: 'success',
		node: selectedNode,
		reference: { source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' },
	})
	expect(replacementResolve).not.toHaveBeenCalled()
	expect(replacementLoad).not.toHaveBeenCalled()
})

it('forwards default and exact selectors unchanged to Source selection', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'entry' }) })
	const selections: [string, string | undefined][] = []
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				(packageId, selector) => {
					selections.push([packageId, selector])
					return { status: 'success', version: 'v1' }
				},
				(_packageId, version) => ({ status: 'success', package: { version, nodes: { entry: node } } }),
			),
		},
	})

	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toMatchObject({
		status: 'success',
		reference: { version: 'v1' },
	})
	expect(
		await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry', selector: ' Stable ' }),
	).toMatchObject({
		status: 'success',
		reference: { version: 'v1' },
	})
	expect(selections).toEqual([
		['pkg', undefined],
		['pkg', ' Stable '],
	])
})

it('projects missing acquisition targets and safe Source failures', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'unused' }) })
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'not-found' }),
				() => ({ status: 'not-found' }),
			),
			missingNode: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				() => ({ status: 'success', package: { version: 'v1', nodes: { entry: node } } }),
			),
			failed: sourceWith(
				() => ({ status: 'failure', error: 'selection unavailable' }),
				() => ({ status: 'failure', error: 'load unavailable' }),
			),
		},
	})

	expect(await resolver.resolve({ source: 'unknown', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'source' },
	})
	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'package' },
	})
	expect(await resolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'package' },
	})
	expect(await resolver.resolve({ source: 'missingNode', package: 'pkg', node: 'absent' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'node' },
	})
	expect(await resolver.resolve({ source: 'failed', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'selection unavailable' },
	})
	expect(await resolver.load({ source: 'failed', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'load unavailable' },
	})
	expect(
		() =>
			new NodeResolver({
				sources: {
					' ': sourceWith(
						() => ({ status: 'not-found' }),
						() => ({ status: 'not-found' }),
					),
				},
			}),
	).toThrow(TypeError)
	expect(
		() =>
			new NodeResolver({
				sources: { catalog: { resolve: () => ({ status: 'not-found' }), load: null } } as never,
			}),
	).toThrow(TypeError)
})

it('rejects mismatched reference forms before consulting a Source', async () => {
	const resolve = vi.fn(() => ({ status: 'success' as const, version: 'v1' }))
	const load = vi.fn(() => ({ status: 'not-found' as const }))
	const resolver = new NodeResolver({ sources: { catalog: sourceWith(resolve, load) } })

	const requestWithVersion = await resolver.resolve({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		version: 'v1',
	} as never)
	const pinnedWithSelector = await resolver.load({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		version: 'v1',
		selector: 'stable',
	} as never)
	for (const result of [requestWithVersion, pinnedWithSelector]) {
		if (result.status !== 'failure' || result.error.code !== 'validation') {
			throw new Error('Expected mismatched reference validation')
		}
	}
	const undefinedOptional = Object.create(null) as {
		source: string
		package: string
		node: string
		selector?: string | undefined
	}
	undefinedOptional.source = 'catalog'
	undefinedOptional.package = 'pkg'
	undefinedOptional.node = 'entry'
	undefinedOptional.selector = undefined
	const referenceWithUndefinedSelector = await resolver.resolve(undefinedOptional)
	expect(referenceWithUndefinedSelector).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'package' },
	})
	expect(resolve).toHaveBeenCalledTimes(1)
	expect(resolve).toHaveBeenCalledWith('pkg')
	expect(load).toHaveBeenCalledExactlyOnceWith('pkg', 'v1')
})

it('projects native reference Pipe messages and paths for malformed and blank fields', async () => {
	const resolve = vi.fn(() => ({ status: 'success' as const, version: 'v1' }))
	const load = vi.fn(() => ({ status: 'not-found' as const }))
	const resolver = new NodeResolver({ sources: { catalog: sourceWith(resolve, load) } })
	const missingReference = await resolver.resolve({ source: 'catalog', node: 'entry' } as never)
	const extraReference = await resolver.resolve({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		extra: true,
	} as never)
	const blankReference = await resolver.resolve({ source: 'catalog', package: ' ', node: 'entry' })
	const blankPinned = await resolver.load({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		version: ' ',
	})

	for (const result of [missingReference, extraReference, blankReference, blankPinned]) {
		if (result.status !== 'failure' || result.error.code !== 'validation')
			throw new Error('Expected reference validation')
		for (const issue of result.error.messages) {
			expect(Object.keys(issue).sort()).toEqual(issue.path === undefined ? ['message'] : ['message', 'path'])
		}
	}
	expect(missingReference).toMatchObject({ error: { messages: [{ path: 'package' }] } })
	expect(extraReference).toMatchObject({
		status: 'failure',
		error: { code: 'validation', messages: [{ message: 'Unexpected property', path: 'extra' }] },
	})
	expect(blankReference).toMatchObject({
		error: { code: 'validation', messages: [{ path: 'package' }] },
	})
	expect(blankPinned).toMatchObject({
		error: { code: 'validation', messages: [{ path: 'version' }] },
	})
	expect(resolve).not.toHaveBeenCalled()
	expect(load).not.toHaveBeenCalled()
})

it('contains unexpected Source exceptions without exposing thrown details', async () => {
	const resolver = new NodeResolver({
		sources: {
			throwsOnResolve: sourceWith(
				() => {
					throw new Error('private selection detail')
				},
				() => ({ status: 'not-found' }),
			),
			throwsOnLoad: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				() => {
					throw new Error('private load detail')
				},
			),
		},
	})

	expect(await resolver.resolve({ source: 'throwsOnResolve', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Package selection failed' },
	})
	expect(await resolver.load({ source: 'throwsOnLoad', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Package load failed' },
	})
})

it('projects malformed Source and Package protocol results to safe acquisition failures', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'unused' }) })
	const resolver = new NodeResolver({
		sources: {
			malformedSelection: sourceWith(
				() => ({ status: 'success', version: ' ' }),
				() => ({ status: 'not-found' }),
			),
			malformedLoad: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				() => ({ status: 'future', package: { version: 'v1', nodes: { entry: node } } }) as never,
			),
		},
	})

	expect(await resolver.resolve({ source: 'malformedSelection', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package selection' },
	})
	expect(await resolver.resolve({ source: 'malformedLoad', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package' },
	})
})

it('does not cache Source or protocol failures and retries later successful results', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'entry' }) })
	let selectionAttempts = 0
	let loadAttempts = 0
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => {
					selectionAttempts += 1
					return selectionAttempts === 1
						? { status: 'failure', error: 'try selection again' }
						: { status: 'success', version: 'v1' }
				},
				(_packageId, version) => {
					loadAttempts += 1
					return loadAttempts === 1
						? ({ status: 'success', package: { version, nodes: { forged: {} } } } as never)
						: { status: 'success', package: { version, nodes: { entry: node } } }
				},
			),
		},
	})

	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'try selection again' },
	})
	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package' },
	})
	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toMatchObject({
		status: 'success',
		node,
		reference: { version: 'v1' },
	})
	expect([selectionAttempts, loadAttempts]).toEqual([3, 2])
})

it('rejects mismatched or partly invalid Packages without invoking Node phases', async () => {
	let phaseCalls = 0
	const node = Node.from({
		output: v.string(),
		run: () => {
			phaseCalls += 1
			return { status: 'success', value: 'unused' }
		},
	})
	const validResolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'failure', error: 'unused selection' }),
				(_packageId, version) => ({ status: 'success', package: { version, nodes: { entry: node } } }),
			),
		},
	})
	expect(await validResolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'success',
		node,
	})
	expect(phaseCalls).toBe(0)

	const mismatchedResolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'failure', error: 'unused selection' }),
				() => ({ status: 'success', package: { version: 'v2', nodes: { entry: node } } }),
			),
		},
	})
	expect(await mismatchedResolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package' },
	})

	const partiallyInvalidResolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'failure', error: 'unused selection' }),
				(_packageId, version) => ({
					status: 'success',
					package: { version, nodes: { entry: node, forged: {} as never } },
				}),
			),
		},
	})
	expect(
		await partiallyInvalidResolver.load({ source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' }),
	).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package' },
	})
	expect(phaseCalls).toBe(0)
})

it('keeps a valid Package cached after a selected export is missing', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'entry' }) })
	const load = vi.fn((_packageId: string, version: string) => ({
		status: 'success' as const,
		package: { version, nodes: { entry: node } },
	}))
	const resolver = new NodeResolver({
		sources: {
			catalog: sourceWith(() => ({ status: 'success', version: 'v1' }), load),
		},
	})

	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'missing' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'node' },
	})
	expect(await resolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toMatchObject({
		status: 'success',
		node,
		reference: { version: 'v1' },
	})
	expect(load).toHaveBeenCalledExactlyOnceWith('pkg', 'v1')
})

it('rejects extra fields at shared Source and Package protocol envelopes', async () => {
	const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'unused' }) })
	const invalidSelectionResolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'success', version: 'v1', extra: true }) as never,
				() => ({ status: 'success', package: { version: 'v1', nodes: { entry: node } } }),
			),
		},
	})
	expect(await invalidSelectionResolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package selection' },
	})

	const invalidPackageEnvelopeResolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				() => ({ status: 'success', package: { version: 'v1', nodes: { entry: node } }, extra: true }) as never,
			),
		},
	})
	expect(await invalidPackageEnvelopeResolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package' },
	})

	const invalidPackageResolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				() =>
					({
						status: 'success',
						package: { version: 'v1', nodes: { entry: node }, extra: true },
					}) as never,
			),
		},
	})
	expect(await invalidPackageResolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package' },
	})

	const invalidReference = await invalidPackageResolver.resolve({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		extra: true,
	} as never)
	if (invalidReference.status !== 'failure' || invalidReference.error.code !== 'validation') {
		throw new Error('Expected malformed reference validation')
	}
	expect(Object.keys(invalidReference.error.messages[0] ?? {}).sort()).toEqual(['message', 'path'])
	const invalidPinnedReference = await invalidPackageResolver.load({
		source: 'catalog',
		package: 'pkg',
		node: 'entry',
		version: 'v1',
		extra: true,
	} as never)
	if (invalidPinnedReference.status !== 'failure' || invalidPinnedReference.error.code !== 'validation') {
		throw new Error('Expected malformed pinned reference validation')
	}
	expect(Object.keys(invalidPinnedReference.error.messages[0] ?? {}).sort()).toEqual(['message', 'path'])

	const inheritedOnlyNode = Node.from({ output: v.undefined(), run: () => ({ status: 'success', value: undefined }) })
	const inheritedResolver = new NodeResolver({
		sources: {
			catalog: sourceWith(
				() => ({ status: 'success', version: 'v1' }),
				() => ({
					status: 'success',
					package: { version: 'v1', nodes: { entry: inheritedOnlyNode } },
				}),
			),
		},
	})
	expect(await inheritedResolver.resolve({ source: 'catalog', package: 'pkg', node: 'toString' })).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'node' },
	})
	expect(
		await inheritedResolver.load({ source: 'catalog', package: 'pkg', node: 'constructor', version: 'v1' }),
	).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'node' },
	})
})
