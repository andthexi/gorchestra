import { v, PipeError, type Pipe } from 'valleyed'

import type { Node as NodeType } from '../node'
import { Node } from '../node/index.js'
import { strictObjectPipe, nonblankStringPipe, nodeReferencePipe, pinnedNodeReferencePipe } from '../protocol'
import type { NodeReference, PinnedNodeReference } from '../protocol'

export type EstablishedNode = NodeType<
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown>,
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown> | undefined
>
export type SourceLoadResult =
	{ status: 'success'; package: Package } | { status: 'not-found' } | { status: 'failure'; error: string }
export type SourceResolveResult =
	{ status: 'success'; version: string } | { status: 'not-found' } | { status: 'failure'; error: string }

export abstract class Source {
	abstract resolve(packageId: string, selector?: string): SourceResolveResult | Promise<SourceResolveResult>
	abstract load(packageId: string, version: string): SourceLoadResult | Promise<SourceLoadResult>
}

export type Package = {
	version: string
	nodes: Record<string, EstablishedNode>
}

export type ResolutionError =
	| { code: 'validation'; messages: { message: string; path?: string }[] }
	| { code: 'not-found'; target: 'source' | 'package' | 'node' }
	| { code: 'acquisition'; message: string }

export type LoadResult = { status: 'success'; node: EstablishedNode } | { status: 'failure'; error: ResolutionError }
export type ResolveResult =
	| { status: 'success'; node: EstablishedNode; reference: PinnedNodeReference }
	| { status: 'failure'; error: ResolutionError }

type CacheKey = { source: string; package: string; version: string }
type PackageLoad = { status: 'success'; value: Package } | { status: 'failure'; error: ResolutionError }

const instanceNodePipe = v.instanceOf<EstablishedNode>(
	Node as unknown as Parameters<typeof v.instanceOf<EstablishedNode>>[0],
)

export class NodeResolver {
	private readonly sources: Readonly<Record<string, Source>>
	private readonly packages: Map<string, PackageLoad> = new Map()
	private readonly inFlightPackages: Map<string, Promise<PackageLoad>> = new Map()

	constructor(config: { sources: Record<string, Source> }) {
		this.sources = config.sources
	}

	async resolve(reference: NodeReference): Promise<ResolveResult> {
		const parsedReference = v.validate(nodeReferencePipe, reference)
		if (!parsedReference.valid)
			return {
				status: 'failure',
				error: { code: 'validation', messages: projectPipeErrors(parsedReference.error) },
			}
		const source = Object.hasOwn(this.sources, reference.source) ? this.sources[reference.source] : undefined
		if (!source) return { status: 'failure', error: { code: 'not-found', target: 'source' } }

		let selection: unknown
		try {
			selection =
				reference.selector === undefined
					? await source.resolve(reference.package)
					: await source.resolve(reference.package, reference.selector)
		} catch {
			return { status: 'failure', error: { code: 'acquisition', message: 'Package selection failed' } }
		}

		const parsedSelection = parseSourceResolveResult(selection)
		switch (parsedSelection.status) {
			case 'not-found':
				return { status: 'failure', error: { code: 'not-found', target: 'package' } }
			case 'failure':
				return acquisitionFailure(parsedSelection.message)
			case 'success':
				break
		}

		const key = { source: reference.source, package: reference.package, version: parsedSelection.version }
		const loaded = await this.loadPackage(source, key)
		if (loaded.status === 'failure') return loaded
		const node = Object.hasOwn(loaded.value.nodes, reference.node) ? loaded.value.nodes[reference.node] : undefined
		if (!node) return { status: 'failure', error: { code: 'not-found', target: 'node' } }
		return {
			status: 'success',
			node,
			reference: {
				source: reference.source,
				package: reference.package,
				node: reference.node,
				version: parsedSelection.version,
			},
		}
	}

	async load(reference: PinnedNodeReference): Promise<LoadResult> {
		const parsedReference = v.validate(pinnedNodeReferencePipe, reference)
		if (!parsedReference.valid)
			return {
				status: 'failure',
				error: { code: 'validation', messages: projectPipeErrors(parsedReference.error) },
			}
		const source = Object.hasOwn(this.sources, reference.source) ? this.sources[reference.source] : undefined
		if (!source) return { status: 'failure', error: { code: 'not-found', target: 'source' } }
		const key = { source: reference.source, package: reference.package, version: reference.version }
		const loaded = await this.loadPackage(source, key)
		if (loaded.status === 'failure') return loaded
		const node = Object.hasOwn(loaded.value.nodes, reference.node) ? loaded.value.nodes[reference.node] : undefined
		if (!node) return { status: 'failure', error: { code: 'not-found', target: 'node' } }
		return { status: 'success', node }
	}

	private async loadPackage(source: Source, key: CacheKey): Promise<PackageLoad> {
		const cacheId = JSON.stringify([key.source, key.package, key.version])
		const cached = this.packages.get(cacheId)
		if (cached) return cached

		let loading = this.inFlightPackages.get(cacheId)
		if (!loading) {
			loading = this.beginPackageLoad(source, key, cacheId)
			this.inFlightPackages.set(cacheId, loading)
		}

		return loading
	}

	private beginPackageLoad(source: Source, key: CacheKey, cacheId: string): Promise<PackageLoad> {
		const pending = this.loadPackageFromSource(source, key, cacheId).finally(() => {
			if (this.inFlightPackages.get(cacheId) === pending) this.inFlightPackages.delete(cacheId)
		})
		return pending
	}

	private async loadPackageFromSource(source: Source, key: CacheKey, cacheId: string): Promise<PackageLoad> {
		let result: unknown
		try {
			result = await source.load(key.package, key.version)
		} catch {
			return { status: 'failure', error: { code: 'acquisition', message: 'Package load failed' } }
		}
		return this.validateLoadedPackage(result, key, cacheId)
	}

	private validateLoadedPackage(result: unknown, key: CacheKey, cacheId: string): PackageLoad {
		try {
			const notFound = v.validate(sourceLoadNotFoundPipe, result)
			if (notFound.valid) return { status: 'failure', error: { code: 'not-found', target: 'package' } }
			const failed = v.validate(sourceFailurePipe, result)
			if (failed.valid) return acquisitionFailure(failed.value.error)
			const loaded = v.validate(sourceLoadSuccessPipe, result)
			if (!loaded.valid) return acquisitionFailure('Invalid Package')
			return this.validatePackageEnvelope(loaded.value.package, key, cacheId)
		} catch {
			return acquisitionFailure('Invalid Package')
		}
	}

	private validatePackageEnvelope(packageValue: unknown, key: CacheKey, cacheId: string): PackageLoad {
		const parsed = compiledPackagePipe(packageValue)
		if (parsed instanceof PipeError) return acquisitionFailure('Invalid Package')
		if (parsed.version !== key.version) return acquisitionFailure('Invalid Package')
		const loaded: PackageLoad = { status: 'success', value: packageValue as Package }
		this.packages.set(cacheId, loaded)
		return loaded
	}
}
const sourceFailurePipe = strictObjectPipe({ status: v.eq('failure'), error: v.string() })
const sourceResolveNotFoundPipe = strictObjectPipe({ status: v.eq('not-found') })
const sourceLoadNotFoundPipe = strictObjectPipe({ status: v.eq('not-found') })
const sourceLoadSuccessPipe = strictObjectPipe({ status: v.eq('success'), package: v.any<unknown>() })
const sourceResolveFailurePipe = strictObjectPipe({ status: v.eq('failure'), error: v.string() })
const sourceResolveSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	version: nonblankStringPipe,
})

const packagePipe = strictObjectPipe({
	version: nonblankStringPipe,
	nodes: v.record(nonblankStringPipe, instanceNodePipe),
})
const compiledPackagePipe = v.compile(packagePipe, { allErrors: true })

function projectPipeErrors(error: PipeError): { message: string; path?: string }[] {
	return error.messages.map(({ message, path }) => (path === undefined ? { message } : { message, path }))
}

function parseSourceResolveResult(
	value: unknown,
): { status: 'success'; version: string } | { status: 'not-found' } | { status: 'failure'; message: string } {
	try {
		const notFound = v.validate(sourceResolveNotFoundPipe, value)
		if (notFound.valid) return { status: 'not-found' }
		const failed = v.validate(sourceResolveFailurePipe, value)
		if (failed.valid) return { status: 'failure', message: failed.value.error }
		const selected = v.validate(sourceResolveSuccessPipe, value)
		return selected.valid
			? { status: 'success', version: selected.value.version }
			: { status: 'failure', message: 'Invalid Package selection' }
	} catch {
		return { status: 'failure', message: 'Invalid Package selection' }
	}
}

function acquisitionFailure(message: string): { status: 'failure'; error: ResolutionError } {
	return { status: 'failure', error: { code: 'acquisition', message } }
}
