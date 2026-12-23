import { Node, Source } from '@gorchestra/nodes'
import type {
	Node as NodeInstance,
	NodeMetadata,
	PackageMetadata,
	PackageVersionMetadata,
	SourceResult,
} from '@gorchestra/nodes'
import { PipeError, v, type Pipe, type PipeOutput } from 'valleyed'

const packageKeyPipe = v.string().pipe(v.min(1))
const versionKeyPipe = v.string().pipe(v.min(1))
const nodeKeyPipe = v.string().pipe(v.min(1))
type SourceNode = NodeInstance<
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown>,
	Pipe<unknown, unknown> | undefined,
	Pipe<unknown, unknown> | undefined
>

export type InMemorySourceCatalog = Record<
	string,
	{
		description?: string
		versions: Record<
			string,
			{
				description?: string
				nodes: Record<
					string,
					{
						description?: string
						node: NodeInstance<
							Pipe<unknown, unknown> | undefined,
							Pipe<unknown, unknown>,
							Pipe<unknown, unknown> | undefined,
							Pipe<unknown, unknown> | undefined
						>
					}
				>
			}
		>
	}
>

const packageDescriptionPipe = v.defaults(v.string(), '')
const versionDescriptionPipe = v.defaults(v.string(), '')
const nodeDescriptionPipe = v.defaults(v.string(), '')
const nodePipe = v.instanceOf<SourceNode>(Node as unknown as abstract new (...args: unknown[]) => SourceNode)
const nodeEntryPipe = v.object({ node: nodePipe, description: nodeDescriptionPipe })
const nodeCatalogPipe = v.record(nodeKeyPipe, nodeEntryPipe)
const versionEntryPipe = v.object({ nodes: nodeCatalogPipe, description: versionDescriptionPipe })
const versionsPipe = v
	.record(versionKeyPipe, versionEntryPipe)
	.pipe(v.custom((versions) => Object.keys(versions).length > 0, 'Package must contain at least one version'))
const packageEntryPipe = v.object({ versions: versionsPipe, description: packageDescriptionPipe })
const catalogPipe = v.record(packageKeyPipe, packageEntryPipe)
const validateCatalog = v.compile(catalogPipe, { allErrors: true })

type Catalog = PipeOutput<typeof catalogPipe>
type PackageEntry = PipeOutput<typeof packageEntryPipe>
type VersionEntry = PipeOutput<typeof versionEntryPipe>
type NodeEntry = PipeOutput<typeof nodeEntryPipe>

export class InMemorySource extends Source {
	readonly #catalog: Catalog

	constructor(catalog: InMemorySourceCatalog) {
		super()
		const validated = validateCatalog(catalog)
		if (validated instanceof PipeError) throw validated as unknown as Error
		this.#catalog = validated
	}

	listPackages(): Promise<SourceResult<PackageMetadata[], never>> {
		return Promise.resolve({
			status: 'success',
			value: Object.keys(this.#catalog).map((id) => ({
				id,
				description: this.#catalog[id]?.description ?? '',
				defaultVersion: Object.keys(this.#catalog[id]?.versions ?? {}).at(-1) ?? '',
			})),
		})
	}

	getPackage(packageId: string): Promise<SourceResult<PackageMetadata, 'package'>> {
		if (!Object.hasOwn(this.#catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const entry = this.#catalog[packageId] as PackageEntry
		return Promise.resolve({
			status: 'success',
			value: {
				id: packageId,
				description: entry.description,
				defaultVersion: Object.keys(entry.versions).at(-1) as string,
			},
		})
	}

	listVersions(packageId: string): Promise<SourceResult<PackageVersionMetadata[], 'package'>> {
		if (!Object.hasOwn(this.#catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.#catalog[packageId] as PackageEntry).versions
		return Promise.resolve({
			status: 'success',
			value: Object.keys(versions).map((version) => ({
				version,
				description: versions[version]?.description ?? '',
			})),
		})
	}

	getVersion(
		packageId: string,
		selector?: string,
	): Promise<SourceResult<PackageVersionMetadata, 'package' | 'version'>> {
		if (!Object.hasOwn(this.#catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.#catalog[packageId] as PackageEntry).versions
		const version = selector === undefined ? Object.keys(versions).at(-1) : selector
		if (version === undefined || !Object.hasOwn(versions, version))
			return Promise.resolve({ status: 'not-found', target: 'version' })
		return Promise.resolve({
			status: 'success',
			value: { version, description: versions[version]?.description ?? '' },
		})
	}

	listNodes(packageId: string, version: string): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>> {
		if (!Object.hasOwn(this.#catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.#catalog[packageId] as PackageEntry).versions
		if (!Object.hasOwn(versions, version)) return Promise.resolve({ status: 'not-found', target: 'version' })
		const nodes = (versions[version] as VersionEntry).nodes
		return Promise.resolve({
			status: 'success',
			value: Object.keys(nodes).map((name) => ({ name, description: nodes[name]?.description ?? '' })),
		})
	}

	getNode(
		packageId: string,
		version: string,
		nodeName: string,
	): Promise<
		SourceResult<
			NodeInstance<
				Pipe<unknown, unknown> | undefined,
				Pipe<unknown, unknown>,
				Pipe<unknown, unknown> | undefined,
				Pipe<unknown, unknown> | undefined
			>,
			'package' | 'version' | 'node'
		>
	> {
		if (!Object.hasOwn(this.#catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.#catalog[packageId] as PackageEntry).versions
		if (!Object.hasOwn(versions, version)) return Promise.resolve({ status: 'not-found', target: 'version' })
		const nodes = (versions[version] as VersionEntry).nodes
		if (!Object.hasOwn(nodes, nodeName)) return Promise.resolve({ status: 'not-found', target: 'node' })
		return Promise.resolve({ status: 'success', value: (nodes[nodeName] as NodeEntry).node })
	}
}
