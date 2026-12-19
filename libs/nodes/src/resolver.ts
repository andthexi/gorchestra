import { v, type Pipe, type PipeError } from 'valleyed'

import { isEstablishedNode } from './node'
import type { Node as NodeDefinition } from './node'
import { strictObjectPipe } from './protocol'
import { nodeReferencePipe, pinnedNodeReferencePipe, type NodeReference, type PinnedNodeReference } from './protocol'

export type EstablishedNode = NodeDefinition<
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown>,
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown> | undefined
>
export type SourceLoadResult =
	{ status: 'success'; package: Package } | { status: 'not-found' } | { status: 'failure'; error: string }
export type SourceResolveResult =
	{ status: 'success'; version: string } | { status: 'not-found' } | { status: 'failure'; error: string }

export interface Source {
	resolve(packageId: string, selector?: string): SourceResolveResult | Promise<SourceResolveResult>
	load(packageId: string, version: string): SourceLoadResult | Promise<SourceLoadResult>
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
type CachedPackage = { version: string; nodes: Record<string, EstablishedNode> }
type PackageLoad = { status: 'success'; value: CachedPackage } | { status: 'failure'; error: ResolutionError }

export class NodeResolver {
	private readonly sources: Readonly<Record<string, Source>>
	private readonly packages: Map<string, CachedPackage> = new Map()
	private readonly inFlightPackages: Map<string, Promise<PackageLoad>> = new Map()

	constructor(config: { sources: Record<string, Source> }) {
		const configuration = copyPlainDataRecord(config)
		const sourceRegistry = configuration && copyPlainDataRecord(configuration.sources)
		if (!configuration || !sourceRegistry) throw new TypeError('Invalid NodeResolver configuration')
		const sources: Record<string, Source> = Object.create(null) as Record<string, Source>
		for (const key of Object.keys(sourceRegistry)) {
			const source = sourceRegistry[key]
			if (key.trim().length === 0 || !isSource(source)) throw new TypeError('Invalid NodeResolver configuration')
			sources[key] = source
		}
		this.sources = sources
	}

	async resolve(reference: NodeReference): Promise<ResolveResult> {
		const capturedResult = copyNodeReference(reference)
		if ('validation' in capturedResult)
			return {
				status: 'failure',
				error: { code: 'validation', messages: capturedResult.validation },
			}
		const captured = capturedResult.reference
		const source = Object.hasOwn(this.sources, captured.source) ? this.sources[captured.source] : undefined
		if (!source) return { status: 'failure', error: { code: 'not-found', target: 'source' } }

		let selection: unknown
		try {
			selection =
				captured.selector === undefined
					? await source.resolve(captured.package)
					: await source.resolve(captured.package, captured.selector)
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

		const key = { source: captured.source, package: captured.package, version: parsedSelection.version }
		const loaded = await this.loadPackage(source, key)
		if (loaded.status === 'failure') return loaded
		const node = Object.hasOwn(loaded.value.nodes, captured.node) ? loaded.value.nodes[captured.node] : undefined
		if (!node) return { status: 'failure', error: { code: 'not-found', target: 'node' } }
		return {
			status: 'success',
			node,
			reference: {
				source: captured.source,
				package: captured.package,
				node: captured.node,
				version: parsedSelection.version,
			},
		}
	}

	async load(reference: PinnedNodeReference): Promise<LoadResult> {
		const capturedResult = copyPinnedReference(reference)
		if ('validation' in capturedResult)
			return {
				status: 'failure',
				error: { code: 'validation', messages: capturedResult.validation },
			}
		const captured = capturedResult.reference
		const source = Object.hasOwn(this.sources, captured.source) ? this.sources[captured.source] : undefined
		if (!source) return { status: 'failure', error: { code: 'not-found', target: 'source' } }
		const key = { source: captured.source, package: captured.package, version: captured.version }
		const loaded = await this.loadPackage(source, key)
		if (loaded.status === 'failure') return loaded
		const node = Object.hasOwn(loaded.value.nodes, captured.node) ? loaded.value.nodes[captured.node] : undefined
		if (!node) return { status: 'failure', error: { code: 'not-found', target: 'node' } }
		return { status: 'success', node }
	}

	private async loadPackage(source: Source, key: CacheKey): Promise<PackageLoad> {
		const cacheId = JSON.stringify([key.source, key.package, key.version])
		const cached = this.packages.get(cacheId)
		if (cached)
			return { status: 'success', value: { version: cached.version, nodes: copyCachedNodes(cached.nodes) } }

		let loading = this.inFlightPackages.get(cacheId)
		if (!loading) {
			loading = this.beginPackageLoad(source, key, cacheId)
			this.inFlightPackages.set(cacheId, loading)
		}

		const loaded = await loading
		return loaded.status === 'success'
			? {
					status: 'success',
					value: { version: loaded.value.version, nodes: copyCachedNodes(loaded.value.nodes) },
				}
			: loaded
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
			const envelope = copyPlainDataRecord(result)
			if (!envelope || typeof envelope.status !== 'string') return acquisitionFailure('Invalid Package')
			switch (envelope.status) {
				case 'not-found': {
					const parsed = v.validate(sourceLoadNotFoundPipe, envelope)
					return parsed.valid
						? { status: 'failure', error: { code: 'not-found', target: 'package' } }
						: acquisitionFailure('Invalid Package')
				}
				case 'failure': {
					const parsed = v.validate(sourceFailurePipe, envelope)
					return parsed.valid ? acquisitionFailure(parsed.value.error) : acquisitionFailure('Invalid Package')
				}
				case 'success':
					return this.validatePackageEnvelope(envelope, key, cacheId)
				default:
					return acquisitionFailure('Invalid Package')
			}
		} catch {
			return acquisitionFailure('Invalid Package')
		}
	}

	private validatePackageEnvelope(envelope: Record<string, unknown>, key: CacheKey, cacheId: string): PackageLoad {
		const sourceResult = v.validate(sourceLoadSuccessPipe, envelope)
		if (!sourceResult.valid || !isRecord(sourceResult.value.package)) return acquisitionFailure('Invalid Package')
		const packageEnvelope = copyPlainDataRecord(sourceResult.value.package)
		if (!packageEnvelope) return acquisitionFailure('Invalid Package')
		const parsed = v.validate(packagePipe, packageEnvelope)
		if (!parsed.valid) return acquisitionFailure('Invalid Package')
		const exports = copyPlainDataRecord(parsed.value.nodes)
		if (parsed.value.version !== key.version || !exports) return acquisitionFailure('Invalid Package')
		const nodes: Record<string, EstablishedNode> = Object.create(null) as Record<string, EstablishedNode>
		for (const [name, node] of Object.entries(exports)) {
			if (name.trim().length === 0 || !isEstablishedNode(node)) return acquisitionFailure('Invalid Package')
			nodes[name] = node
		}
		const value = { version: parsed.value.version, nodes }
		this.packages.set(cacheId, value)
		return { status: 'success', value }
	}
}
const sourceFailurePipe = strictObjectPipe(
	['status', 'error'],
	v.object({ status: v.eq('failure'), error: v.string() }),
)
const sourceResolveNotFoundPipe = strictObjectPipe(['status'], v.object({ status: v.eq('not-found') }))
const sourceLoadNotFoundPipe = strictObjectPipe(['status'], v.object({ status: v.eq('not-found') }))
const sourceLoadSuccessPipe = strictObjectPipe(
	['status', 'package'],
	v.object({ status: v.eq('success'), package: v.custom<Record<string, unknown>>((value) => isRecord(value)) }),
)
const sourceResolveFailurePipe = strictObjectPipe(
	['status', 'error'],
	v.object({ status: v.eq('failure'), error: v.string() }),
)
const sourceResolveSuccessPipe = strictObjectPipe(
	['status', 'version'],
	v.object({ status: v.eq('success'), version: v.string() }),
)
const packagePipe = strictObjectPipe(
	['version', 'nodes'],
	v.object({
		version: v.string(),
		nodes: v.custom<Record<string, unknown>>((value) => isRecord(value)),
	}),
)
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function copyCachedNodes(nodes: Record<string, EstablishedNode>): Record<string, EstablishedNode> {
	const copy: Record<string, EstablishedNode> = Object.create(null) as Record<string, EstablishedNode>
	for (const key of Object.keys(nodes)) {
		const node = nodes[key]
		if (node) copy[key] = node
	}
	return copy
}

function copyNodeReference(
	value: unknown,
): { reference: NodeReference } | { validation: { message: string; path?: string }[] } {
	const reference = copyPlainDataRecord(value)
	if (!reference) return { validation: [{ message: 'must be plain object' }] }
	const parsed = v.validate(nodeReferencePipe, reference)
	if (!parsed.valid) return { validation: projectPipeErrors(parsed.error) }
	const captured: NodeReference = {
		source: parsed.value.source,
		package: parsed.value.package,
		node: parsed.value.node,
	}
	if (parsed.value.selector !== undefined) captured.selector = parsed.value.selector
	return { reference: captured }
}

function copyPinnedReference(
	value: unknown,
): { reference: PinnedNodeReference } | { validation: { message: string; path?: string }[] } {
	const reference = copyPlainDataRecord(value)
	if (!reference) return { validation: [{ message: 'must be plain object' }] }
	const parsed = v.validate(pinnedNodeReferencePipe, reference)
	if (!parsed.valid) return { validation: projectPipeErrors(parsed.error) }
	return { reference: parsed.value }
}

function projectPipeErrors(error: PipeError): { message: string; path?: string }[] {
	return error.messages.map(({ message, path }) => (path === undefined ? { message } : { message, path }))
}

function copyPlainDataRecord(value: unknown): Record<string, unknown> | undefined {
	try {
		if (!isRecord(value)) return undefined
		const prototype: object | null = Object.getPrototypeOf(value) as object | null
		if (prototype !== Object.prototype && prototype !== null) return undefined
		const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>
		for (const key of Reflect.ownKeys(value)) {
			if (typeof key !== 'string') return undefined
			const descriptor: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(value, key)
			if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return undefined
			const propertyValue: unknown = descriptor.value
			copy[key] = propertyValue
		}
		return copy
	} catch {
		return undefined
	}
}
const isSource = (value: unknown): value is Source => {
	if (typeof value !== 'object' || value === null) return false
	try {
		return typeof Reflect.get(value, 'resolve') === 'function' && typeof Reflect.get(value, 'load') === 'function'
	} catch {
		return false
	}
}

function parseSourceResolveResult(
	value: unknown,
): { status: 'success'; version: string } | { status: 'not-found' } | { status: 'failure'; message: string } {
	try {
		const envelope = copyPlainDataRecord(value)
		if (!envelope || typeof envelope.status !== 'string')
			return { status: 'failure', message: 'Invalid Package selection' }
		switch (envelope.status) {
			case 'not-found': {
				const parsed = v.validate(sourceResolveNotFoundPipe, envelope)
				return parsed.valid
					? { status: 'not-found' }
					: { status: 'failure', message: 'Invalid Package selection' }
			}
			case 'failure': {
				const parsed = v.validate(sourceResolveFailurePipe, envelope)
				return parsed.valid
					? { status: 'failure', message: parsed.value.error }
					: { status: 'failure', message: 'Invalid Package selection' }
			}
			case 'success': {
				const parsed = v.validate(sourceResolveSuccessPipe, envelope)
				return parsed.valid && parsed.value.version.trim().length > 0
					? { status: 'success', version: parsed.value.version }
					: { status: 'failure', message: 'Invalid Package selection' }
			}
			default:
				return { status: 'failure', message: 'Invalid Package selection' }
		}
	} catch {
		return { status: 'failure', message: 'Invalid Package selection' }
	}
}

function acquisitionFailure(message: string): { status: 'failure'; error: ResolutionError } {
	return { status: 'failure', error: { code: 'acquisition', message } }
}
