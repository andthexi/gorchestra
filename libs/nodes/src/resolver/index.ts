import { v } from 'valleyed'
import type { PipeError } from 'valleyed'

import type { ContractSchema, Node } from '../node/index.js'
import { nodeReferencePipe, pinnedNodeReferencePipe } from '../protocol/index.js'
import type { NodeReference, PinnedNodeReference } from '../protocol/index.js'
import { getNodeResultPipe, getVersionResultPipe } from '../source/index.js'
import type { Source } from '../source/index.js'

type AcquiredNode = Node<
	ContractSchema | undefined,
	ContractSchema,
	ContractSchema | undefined,
	ContractSchema | undefined
>

export type ResolutionError =
	| { code: 'validation'; messages: { message: string; path?: string }[] }
	| { code: 'not-found'; target: 'source' | 'package' | 'version' | 'node' }
	| { code: 'acquisition'; message: string }

export type LoadResult =
	| {
			status: 'success'
			node: Node<
				ContractSchema | undefined,
				ContractSchema,
				ContractSchema | undefined,
				ContractSchema | undefined
			>
	  }
	| { status: 'failure'; error: ResolutionError }
export type ResolveResult =
	| {
			status: 'success'
			node: Node<
				ContractSchema | undefined,
				ContractSchema,
				ContractSchema | undefined,
				ContractSchema | undefined
			>
			reference: PinnedNodeReference
	  }
	| { status: 'failure'; error: ResolutionError }

export class NodeResolver {
	private readonly sources: Readonly<Record<string, Source>>
	private readonly nodes: Map<string, AcquiredNode> = new Map()
	private readonly inFlightNodes: Map<string, Promise<LoadResult>> = new Map()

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
					? await source.getVersion(reference.package)
					: await source.getVersion(reference.package, reference.selector)
		} catch {
			return acquisitionFailure('Package version selection failed')
		}

		let version: string
		try {
			const parsedSelection = v.validate(getVersionResultPipe, selection)
			if (!parsedSelection.valid) return acquisitionFailure('Invalid Package version selection')
			switch (parsedSelection.value.status) {
				case 'not-found':
					return { status: 'failure', error: { code: 'not-found', target: parsedSelection.value.target } }
				case 'failure':
					return acquisitionFailure(parsedSelection.value.error)
				case 'success':
					version = parsedSelection.value.value.version
					break
				default:
					throw new Error('Unsupported Source version selection result')
			}
		} catch {
			return acquisitionFailure('Invalid Package version selection')
		}

		const loaded = await this.loadNode(source, {
			source: reference.source,
			package: reference.package,
			node: reference.node,
			version,
		})
		if (loaded.status === 'failure') return loaded

		return {
			status: 'success',
			node: loaded.node,
			reference: {
				source: reference.source,
				package: reference.package,
				node: reference.node,
				version,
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

		return this.loadNode(source, reference)
	}

	private loadNode(source: Source, reference: PinnedNodeReference): Promise<LoadResult> {
		const cacheId = JSON.stringify([reference.source, reference.package, reference.version, reference.node])
		const cached = this.nodes.get(cacheId)
		if (cached) return Promise.resolve({ status: 'success', node: cached })

		const pending = this.inFlightNodes.get(cacheId)
		if (pending) return pending

		const acquisition = Promise.resolve().then(async (): Promise<LoadResult> => {
			let acquired: unknown
			try {
				acquired = await source.getNode(reference.package, reference.version, reference.node)
			} catch {
				return acquisitionFailure('Node acquisition failed')
			}

			try {
				const parsedAcquisition = v.validate(getNodeResultPipe, acquired)
				if (!parsedAcquisition.valid) return acquisitionFailure('Invalid Node acquisition')
				switch (parsedAcquisition.value.status) {
					case 'not-found':
						return {
							status: 'failure',
							error: { code: 'not-found', target: parsedAcquisition.value.target },
						}
					case 'failure':
						return acquisitionFailure(parsedAcquisition.value.error)
					case 'success': {
						const node = parsedAcquisition.value.value
						this.nodes.set(cacheId, node)
						return { status: 'success', node }
					}
					default:
						throw new Error('Unsupported Source Node acquisition result')
				}
			} catch {
				return acquisitionFailure('Invalid Node acquisition')
			}
		})
		const pendingResult = acquisition.finally(() => {
			if (this.inFlightNodes.get(cacheId) === pendingResult) this.inFlightNodes.delete(cacheId)
		})
		this.inFlightNodes.set(cacheId, pendingResult)
		return pendingResult
	}
}

function projectPipeErrors(error: PipeError): { message: string; path?: string }[] {
	return error.messages.map(({ message, path }) => (path === undefined ? { message } : { message, path }))
}

function acquisitionFailure(message: string): { status: 'failure'; error: ResolutionError } {
	return { status: 'failure', error: { code: 'acquisition', message } }
}
