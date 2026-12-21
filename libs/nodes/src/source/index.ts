import { v, type Pipe } from 'valleyed'

import type { Node as NodeType } from '../node'
import { Node } from '../node/index.js'
import { nonblankStringPipe, strictObjectPipe } from '../protocol'

export type PackageMetadata = { id: string; description: string; defaultVersion: string }
export type PackageVersionMetadata = { version: string; description: string }
export type NodeMetadata = { name: string; description: string }

export type SourceResult<Value, Target extends 'package' | 'version' | 'node' = 'package' | 'version' | 'node'> =
	{ status: 'success'; value: Value } | { status: 'not-found'; target: Target } | { status: 'failure'; error: string }

export type EstablishedNode = NodeType<
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown>,
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown> | undefined
>

export abstract class Source {
	abstract listPackages(): Promise<SourceResult<PackageMetadata[], never>>
	abstract getPackage(packageId: string): Promise<SourceResult<PackageMetadata, 'package'>>
	abstract listVersions(packageId: string): Promise<SourceResult<PackageVersionMetadata[], 'package'>>
	abstract getVersion(
		packageId: string,
		selector?: string,
	): Promise<SourceResult<PackageVersionMetadata, 'package' | 'version'>>
	abstract listNodes(packageId: string, version: string): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>>
	abstract getNode(
		packageId: string,
		version: string,
		nodeName: string,
	): Promise<SourceResult<EstablishedNode, 'package' | 'version' | 'node'>>
}

const packageMetadataPipe = strictObjectPipe({
	id: nonblankStringPipe,
	description: v.string(),
	defaultVersion: nonblankStringPipe,
})
const packageVersionMetadataPipe = strictObjectPipe({
	version: nonblankStringPipe,
	description: v.string(),
})
const nodeMetadataPipe = strictObjectPipe({
	name: nonblankStringPipe,
	description: v.string(),
})
const establishedNodePipe = v
	.instanceOf<EstablishedNode>(Node as unknown as Parameters<typeof v.instanceOf<EstablishedNode>>[0])
	.pipe(v.custom<EstablishedNode>(isEstablishedNode, 'Must be an established Node'))
const nodeSuccessPipe = strictObjectPipe({ status: v.eq('success'), value: establishedNodePipe })

const sourceFailurePipe = strictObjectPipe({ status: v.eq('failure'), error: v.string() })
const packageNotFoundPipe = strictObjectPipe({ status: v.eq('not-found'), target: v.eq('package') })
const versionNotFoundPipe = strictObjectPipe({ status: v.eq('not-found'), target: v.eq('version') })
const nodeNotFoundPipe = strictObjectPipe({ status: v.eq('not-found'), target: v.eq('node') })
const packageMetadataSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: packageMetadataPipe,
})
const packageVersionMetadataSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: packageVersionMetadataPipe,
})
const packageMetadataListSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: v.array(packageMetadataPipe),
})
const packageVersionMetadataListSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: v.array(packageVersionMetadataPipe),
})
const nodeMetadataListSuccessPipe = strictObjectPipe({
	status: v.eq('success'),
	value: v.array(nodeMetadataPipe),
})

export const listPackagesResultPipe = v.or([packageMetadataListSuccessPipe, sourceFailurePipe])
export const getPackageResultPipe = v.or([packageMetadataSuccessPipe, packageNotFoundPipe, sourceFailurePipe])
export const listVersionsResultPipe = v.or([
	packageVersionMetadataListSuccessPipe,
	packageNotFoundPipe,
	sourceFailurePipe,
])
export const getVersionResultPipe = v.or([
	packageVersionMetadataSuccessPipe,
	packageNotFoundPipe,
	versionNotFoundPipe,
	sourceFailurePipe,
])
export const listNodesResultPipe = v.or([
	nodeMetadataListSuccessPipe,
	packageNotFoundPipe,
	versionNotFoundPipe,
	sourceFailurePipe,
])
export const getNodeResultPipe = v.or([
	nodeSuccessPipe,
	packageNotFoundPipe,
	versionNotFoundPipe,
	nodeNotFoundPipe,
	sourceFailurePipe,
])

function isEstablishedNode(value: unknown): value is EstablishedNode {
	if (!(value instanceof Node)) return false

	for (const key of ['prepare', 'run', 'process', 'runDefinition', 'compiledOutput']) {
		const descriptor = Object.getOwnPropertyDescriptor(value, key)
		if (!descriptor || !('value' in descriptor) || typeof descriptor.value !== 'function') return false
	}

	for (const key of ['compiledInput', 'compiledError', 'compiledContinuation']) {
		const descriptor = Object.getOwnPropertyDescriptor(value, key)
		if (!descriptor || !('value' in descriptor)) return false
		if (descriptor.value !== undefined && typeof descriptor.value !== 'function') return false
	}

	return true
}
