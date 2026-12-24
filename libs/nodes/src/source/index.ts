import type { AnyNode } from '../node/index.js'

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
	): Promise<SourceResult<AnyNode, 'package' | 'version' | 'node'>>
}
