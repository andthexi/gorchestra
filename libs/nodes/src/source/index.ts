import { v } from 'valleyed'

import type { ContractSchema, Node as NodeType } from '../node/index.js'
import { Node } from '../node/index.js'
import { nonblankStringPipe, strictObjectPipe } from '../protocol/index.js'

export type PackageMetadata = { id: string; description: string; defaultVersion: string }
export type PackageVersionMetadata = { version: string; description: string }
export type NodeMetadata = { name: string; description: string }

export type SourceResult<Value, Target extends 'package' | 'version' | 'node' = 'package' | 'version' | 'node'> =
	{ status: 'success'; value: Value } | { status: 'not-found'; target: Target } | { status: 'failure'; error: string }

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
	): Promise<
		SourceResult<
			NodeType<
				ContractSchema | undefined,
				ContractSchema,
				ContractSchema | undefined,
				ContractSchema | undefined
			>,
			'package' | 'version' | 'node'
		>
	>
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
const nodePipe = v.instanceOf<
	NodeType<ContractSchema | undefined, ContractSchema, ContractSchema | undefined, ContractSchema | undefined>
>(
	Node as unknown as abstract new (
		...args: unknown[]
	) => NodeType<ContractSchema | undefined, ContractSchema, ContractSchema | undefined, ContractSchema | undefined>,
)
const nodeSuccessPipe = strictObjectPipe({ status: v.eq('success'), value: nodePipe })

const sourceFailurePipe = strictObjectPipe({ status: v.eq('failure'), error: v.string() })
const notFoundPackagePipe = strictObjectPipe({ status: v.eq('not-found'), target: v.in(['package']) })
const notFoundPackageVersionPipe = strictObjectPipe({ status: v.eq('not-found'), target: v.in(['package', 'version']) })
const notFoundPackageVersionNodePipe = strictObjectPipe({
	status: v.eq('not-found'),
	target: v.in(['package', 'version', 'node']),
})
const packageMetadataSuccessPipe = strictObjectPipe({ status: v.eq('success'), value: packageMetadataPipe })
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
const nodeMetadataListSuccessPipe = strictObjectPipe({ status: v.eq('success'), value: v.array(nodeMetadataPipe) })

export const listPackagesResultPipe = v.discriminate((result) => result.status, {
	success: packageMetadataListSuccessPipe,
	failure: sourceFailurePipe,
})
export const getPackageResultPipe = v.discriminate((result) => result.status, {
	success: packageMetadataSuccessPipe,
	'not-found': notFoundPackagePipe,
	failure: sourceFailurePipe,
})
export const listVersionsResultPipe = v.discriminate((result) => result.status, {
	success: packageVersionMetadataListSuccessPipe,
	'not-found': notFoundPackagePipe,
	failure: sourceFailurePipe,
})
export const getVersionResultPipe = v.discriminate((result) => result.status, {
	success: packageVersionMetadataSuccessPipe,
	'not-found': notFoundPackageVersionPipe,
	failure: sourceFailurePipe,
})
export const listNodesResultPipe = v.discriminate((result) => result.status, {
	success: nodeMetadataListSuccessPipe,
	'not-found': notFoundPackageVersionPipe,
	failure: sourceFailurePipe,
})
export const getNodeResultPipe = v.discriminate((result) => result.status, {
	success: nodeSuccessPipe,
	'not-found': notFoundPackageVersionNodePipe,
	failure: sourceFailurePipe,
})
