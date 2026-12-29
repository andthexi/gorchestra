import type { SchemaValue } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

import type { Node } from '../nodes/index.js'
import type { NodeReference, PinnedNodeReference } from '../types.js'
import { nodeReferenceSchema, pinnedNodeReferenceSchema, validationErrorSchema } from '../types.js'
import type { Source } from './source.js'
import { SourceWrapper } from './source.js'

export const resolutionErrorSchema = s.discriminate('code', {
	validation: validationErrorSchema,
	'not-found': s.object({ code: s.is('not-found'), target: s.in(['source', 'package', 'version', 'node']) }),
	acquisition: s.object({ code: s.is('acquisition'), message: s.string() }),
})
export type ResolutionError = SchemaValue<typeof resolutionErrorSchema>

export type LoadResult = { status: 'success'; node: Node } | { status: 'failure'; error: ResolutionError }
export type ResolutionResult =
	{ status: 'success'; node: Node; reference: PinnedNodeReference } | { status: 'failure'; error: ResolutionError }

export class NodeResolver {
	readonly #sources: Readonly<Record<string, Source>>
	readonly #nodes: Map<string, Node> = new Map()
	readonly #inFlightNodes: Map<string, Promise<LoadResult>> = new Map()
	readonly #wrapper = new SourceWrapper()

	constructor(config: { sources: Record<string, Source> }) {
		this.#sources = config.sources
	}

	async resolve(reference: NodeReference | PinnedNodeReference): Promise<ResolutionResult> {
		const referenceValidation = s.or([nodeReferenceSchema, pinnedNodeReferenceSchema]).validate(reference)
		if (!referenceValidation.valid)
			return { status: 'failure', error: { code: 'validation', errors: [...referenceValidation.error.errors] } }
		reference = referenceValidation.value

		const source = Object.hasOwn(this.#sources, reference.source) ? this.#sources[reference.source] : undefined
		if (!source) return { status: 'failure', error: { code: 'not-found', target: 'source' } }

		const selectionResult = await this.#wrapper.getVersion(
			source,
			reference.package,
			'version' in reference ? reference.version : reference.selector,
		)
		if (selectionResult.status === 'failure')
			return { status: 'failure', error: { code: 'acquisition', message: selectionResult.error } }
		if (selectionResult.status === 'not-found')
			return { status: 'failure', error: { code: 'not-found', target: selectionResult.target } }

		const pinnedReference: PinnedNodeReference = {
			source: reference.source,
			package: reference.package,
			node: reference.node,
			version: selectionResult.value.version,
		}

		const loaded = await this.#loadNode(source, pinnedReference)
		if (loaded.status === 'failure') return loaded

		return { status: 'success', node: loaded.node, reference: pinnedReference }
	}

	async load(reference: PinnedNodeReference): Promise<LoadResult> {
		const referenceValidation = pinnedNodeReferenceSchema.validate(reference)
		if (!referenceValidation.valid)
			return { status: 'failure', error: { code: 'validation', errors: [...referenceValidation.error.errors] } }
		reference = referenceValidation.value

		const source = Object.hasOwn(this.#sources, reference.source) ? this.#sources[reference.source] : undefined
		if (!source) return { status: 'failure', error: { code: 'not-found', target: 'source' } }

		return this.#loadNode(source, reference)
	}

	#loadNode(source: Source, reference: PinnedNodeReference): Promise<LoadResult> {
		const cacheId = JSON.stringify([reference.source, reference.package, reference.version, reference.node])
		const cached = this.#nodes.get(cacheId)
		if (cached) return Promise.resolve({ status: 'success', node: cached })

		const pending = this.#inFlightNodes.get(cacheId)
		if (pending) return pending

		const acquisition = Promise.resolve().then(async (): Promise<LoadResult> => {
			const acquiredResult = await this.#wrapper.getNode(
				source,
				reference.package,
				reference.version,
				reference.node,
			)
			if (acquiredResult.status === 'failure')
				return { status: 'failure', error: { code: 'acquisition', message: acquiredResult.error } }
			if (acquiredResult.status === 'not-found')
				return { status: 'failure', error: { code: 'not-found', target: acquiredResult.target } }

			const node = acquiredResult.value
			this.#nodes.set(cacheId, node)
			return { status: 'success', node }
		})

		const pendingResult = acquisition.finally(() => {
			if (this.#inFlightNodes.get(cacheId) === pendingResult) this.#inFlightNodes.delete(cacheId)
		})
		this.#inFlightNodes.set(cacheId, pendingResult)
		return pendingResult
	}
}

if (import.meta.vitest) {
	const { expect, it, vi } = import.meta.vitest
	const { Node } = await import('../nodes/index.js')
	const createSource = (node: Node) => ({
		getVersion: vi.fn<Source['getVersion']>(() =>
			Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } }),
		),
		getNode: vi.fn<Source['getNode']>(() => Promise.resolve({ status: 'success', value: node })),
	})
	const reference: NodeReference = { source: 'local', package: 'pkg', node: 'entry' }
	const pin: PinnedNodeReference = { ...reference, version: 'v1' }

	it('selects a free reference, acquires the exact version, and reuses it for pinned loads', async () => {
		let effects = 0
		const node = Node.from({
			run: () => {
				effects += 1
				return { status: 'success' }
			},
		})
		const source = createSource(node)
		const resolver = new NodeResolver({ sources: { local: source } })
		expect(await resolver.resolve({ ...reference, selector: 'release' })).toEqual({
			status: 'success',
			node,
			reference: pin,
		})
		expect(source.getVersion).toHaveBeenCalledExactlyOnceWith('pkg', 'release')
		expect(source.getNode).toHaveBeenCalledExactlyOnceWith('pkg', 'v1', 'entry')
		expect(await resolver.load(pin)).toEqual({ status: 'success', node })
		expect(source.getVersion).toHaveBeenCalledOnce()
		expect(source.getNode).toHaveBeenCalledOnce()
		expect(effects).toBe(0)
	})

	it('loads a pin directly without selecting a version or falling back after absence', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const source = createSource(node)
		source.getNode.mockResolvedValue({ status: 'not-found', target: 'version' })
		const resolver = new NodeResolver({ sources: { local: source } })
		expect(await resolver.load({ ...pin, version: 'missing' })).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'version' },
		})
		expect(source.getNode).toHaveBeenCalledExactlyOnceWith('pkg', 'missing', 'entry')
		expect(source.getVersion).not.toHaveBeenCalled()
	})

	it('rejects invalid references and inherited Sources before provider calls', async () => {
		const source = createSource(Node.from({ run: () => ({ status: 'success' }) }))
		const sources: Record<string, Source> = { local: source }
		Object.setPrototypeOf(sources, { inherited: source })
		const resolver = new NodeResolver({ sources })
		const invalid = await resolver.resolve({ ...reference, source: '' })
		if (invalid.status !== 'failure' || invalid.error.code !== 'validation')
			throw new Error('Expected reference rejection')
		expect(invalid.error.errors).toMatchObject([{ path: ['source'] }])
		expect(await resolver.load({ ...pin, version: '' })).toMatchObject({
			status: 'failure',
			error: { code: 'validation' },
		})
		expect(await resolver.resolve({ ...reference, source: 'inherited' })).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'source' },
		})
		expect(await resolver.load({ ...pin, source: 'missing' })).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'source' },
		})
		expect(source.getVersion).not.toHaveBeenCalled()
		expect(source.getNode).not.toHaveBeenCalled()
	})

	it('maps selected and acquired operation results into resolution errors', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const source = createSource(node)
		const resolver = new NodeResolver({ sources: { local: source } })
		source.getVersion.mockResolvedValue({ status: 'not-found', target: 'package' })
		expect(await resolver.resolve(reference)).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'package' },
		})
		source.getVersion.mockResolvedValue({ status: 'failure', error: 'selection unavailable' })
		expect(await resolver.resolve(reference)).toEqual({
			status: 'failure',
			error: { code: 'acquisition', message: 'selection unavailable' },
		})
		source.getVersion.mockResolvedValue({ status: 'success', value: { version: 'v1', description: '' } })
		source.getNode.mockResolvedValue({ status: 'not-found', target: 'node' })
		expect(await resolver.resolve(reference)).toEqual({
			status: 'failure',
			error: { code: 'not-found', target: 'node' },
		})
		source.getNode.mockResolvedValue({ status: 'failure', error: 'acquisition unavailable' })
		expect(await resolver.load(pin)).toEqual({
			status: 'failure',
			error: { code: 'acquisition', message: 'acquisition unavailable' },
		})
	})

	it('shares an overlapping exact acquisition across resolve and load calls', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const source = createSource(node)
		const entered = Promise.withResolvers<void>()
		const acquisition = Promise.withResolvers<Awaited<ReturnType<Source['getNode']>>>()
		source.getNode.mockImplementation(() => {
			entered.resolve()
			return acquisition.promise
		})
		const resolver = new NodeResolver({ sources: { local: source } })
		const first = resolver.resolve(reference)
		const second = resolver.resolve(reference)
		await entered.promise
		const loaded = resolver.load(pin)
		try {
			expect(source.getNode).toHaveBeenCalledOnce()
		} finally {
			acquisition.resolve({ status: 'success', value: node })
		}
		const results = await Promise.all([first, second, loaded])
		for (const result of results) expect(result).toMatchObject({ status: 'success', node })
		expect(await resolver.load(pin)).toEqual({ status: 'success', node })
		expect(source.getNode).toHaveBeenCalledOnce()
		expect(source.getVersion).toHaveBeenCalledTimes(2)
	})

	it('clears failed in-flight acquisitions and retries instead of caching failures', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const initial of [
			{ status: 'not-found', target: 'node' },
			{ status: 'failure', error: 'retry later' },
		] as const) {
			const source = createSource(node)
			let attempts = 0
			source.getNode.mockImplementation(() =>
				Promise.resolve<Awaited<ReturnType<Source['getNode']>>>(
					++attempts === 1 ? initial : { status: 'success', value: node },
				),
			)
			const resolver = new NodeResolver({ sources: { local: source } })
			expect(await resolver.load(pin)).toMatchObject({ status: 'failure' })
			expect(await resolver.load(pin)).toEqual({ status: 'success', node })
			expect(await resolver.load(pin)).toEqual({ status: 'success', node })
			expect(source.getNode).toHaveBeenCalledTimes(2)
			expect(source.getVersion).not.toHaveBeenCalled()
		}
	})

	it('keeps acquisition caches independent by Source, Package, version and Node name', async () => {
		const source = createSource(Node.from({ run: () => ({ status: 'success' }) }))
		const other = createSource(Node.from({ run: () => ({ status: 'success' }) }))
		const resolver = new NodeResolver({ sources: { local: source, other } })
		for (const exact of [
			pin,
			{ ...pin, package: 'other' },
			{ ...pin, version: 'v2' },
			{ ...pin, node: 'other' },
			{ ...pin, source: 'other' },
		]) {
			expect(await resolver.load(exact)).toMatchObject({ status: 'success' })
			expect(await resolver.load(exact)).toMatchObject({ status: 'success' })
		}
		expect(source.getNode).toHaveBeenCalledTimes(4)
		expect(other.getNode).toHaveBeenCalledOnce()
	})

	it('selects moving versions without changing an earlier exact pin', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const source = createSource(node)
		let version = 'v1'
		source.getVersion.mockImplementation(() =>
			Promise.resolve<Awaited<ReturnType<Source['getVersion']>>>({
				status: 'success',
				value: { version, description: '' },
			}),
		)
		const resolver = new NodeResolver({ sources: { local: source } })
		const first = await resolver.resolve(reference)
		if (first.status !== 'success') throw new Error('Expected first selection')
		version = 'v2'
		const second = await resolver.resolve(reference)
		if (second.status !== 'success') throw new Error('Expected second selection')
		expect(first.reference.version).toBe('v1')
		expect(second.reference.version).toBe('v2')
		expect(await resolver.load(first.reference)).toEqual({ status: 'success', node })
		expect(source.getVersion).toHaveBeenCalledTimes(2)
		expect(source.getNode).toHaveBeenCalledTimes(2)
	})
}
