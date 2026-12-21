import { Node, Source } from '@gorchestra/nodes'
import type {
	EstablishedNode,
	NodeMetadata,
	PackageMetadata,
	PackageVersionMetadata,
	SourceResult,
} from '@gorchestra/nodes'
import { v, type Pipe, type PipeInput, type PipeOutput } from 'valleyed'

const nonblankStringPipe = v.string().pipe(v.custom((value) => value.trim().length > 0, 'Must not be blank'))

export type InMemorySourceCatalog = Record<
	string,
	{
		description?: string
		versions: Record<
			string,
			{
				description?: string
				nodes: Record<string, { description?: string; node: EstablishedNode }>
			}
		>
	}
>

const descriptionPipe = v.defaults(v.string(), '')
const nodePipe = v
	.instanceOf<EstablishedNode>(Node as unknown as Parameters<typeof v.instanceOf<EstablishedNode>>[0])
	.pipe(
		v.custom<EstablishedNode>(
			(value) =>
				value instanceof Node &&
				Object.hasOwn(value, 'prepare') &&
				Object.hasOwn(value, 'run') &&
				Object.hasOwn(value, 'process'),
			'Must be an established Node',
		),
	)

const nodeEntryPipe = strictEntryPipe(['node'], ['description']).pipe(
	v.object({ description: descriptionPipe, node: nodePipe }),
)
const nodeCatalogPipe = objectRecordPipe(nodeEntryPipe)
const versionEntryPipe = strictEntryPipe(['nodes'], ['description']).pipe(
	v.object({ description: descriptionPipe, nodes: nodeCatalogPipe }),
)
const versionsPipe = objectRecordPipe(versionEntryPipe).pipe(
	v.custom((versions) => Object.keys(versions).length > 0, 'Package must contain at least one version'),
)
const packageEntryPipe = strictEntryPipe(['versions'], ['description']).pipe(
	v.object({ description: descriptionPipe, versions: versionsPipe }),
)
const catalogPipe = objectRecordPipe(packageEntryPipe)

type Catalog = PipeOutput<typeof catalogPipe>
type PackageEntry = PipeOutput<typeof packageEntryPipe>
type VersionEntry = PipeOutput<typeof versionEntryPipe>
type NodeEntry = PipeOutput<typeof nodeEntryPipe>

export class InMemorySource extends Source {
	private readonly catalog: Catalog

	constructor(catalog: InMemorySourceCatalog) {
		super()
		const validated = v.validate(catalogPipe, catalog)
		if (!validated.valid) throw validated.error as unknown as Error
		this.catalog = validated.value
	}

	listPackages(): Promise<SourceResult<PackageMetadata[], never>> {
		return Promise.resolve({
			status: 'success',
			value: Object.keys(this.catalog).map((id) => ({
				id,
				description: this.catalog[id]?.description ?? '',
				defaultVersion: Object.keys(this.catalog[id]?.versions ?? {}).at(-1) ?? '',
			})),
		})
	}

	getPackage(packageId: string): Promise<SourceResult<PackageMetadata, 'package'>> {
		if (!Object.hasOwn(this.catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const entry = this.catalog[packageId] as PackageEntry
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
		if (!Object.hasOwn(this.catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.catalog[packageId] as PackageEntry).versions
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
		if (!Object.hasOwn(this.catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.catalog[packageId] as PackageEntry).versions
		const version = selector === undefined ? Object.keys(versions).at(-1) : selector
		if (version === undefined || !Object.hasOwn(versions, version))
			return Promise.resolve({ status: 'not-found', target: 'version' })
		return Promise.resolve({
			status: 'success',
			value: { version, description: versions[version]?.description ?? '' },
		})
	}

	listNodes(packageId: string, version: string): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>> {
		if (!Object.hasOwn(this.catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.catalog[packageId] as PackageEntry).versions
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
	): Promise<SourceResult<EstablishedNode, 'package' | 'version' | 'node'>> {
		if (!Object.hasOwn(this.catalog, packageId)) return Promise.resolve({ status: 'not-found', target: 'package' })
		const versions = (this.catalog[packageId] as PackageEntry).versions
		if (!Object.hasOwn(versions, version)) return Promise.resolve({ status: 'not-found', target: 'version' })
		const nodes = (versions[version] as VersionEntry).nodes
		if (!Object.hasOwn(nodes, nodeName)) return Promise.resolve({ status: 'not-found', target: 'node' })
		return Promise.resolve({ status: 'success', value: (nodes[nodeName] as NodeEntry).node })
	}
}

function strictEntryPipe(required: string[], optional: string[]): Pipe<unknown, unknown> {
	const allowed = new Set([...required, ...optional])
	return v.custom((value) => {
		if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
		const prototype = Reflect.getPrototypeOf(value)
		if (prototype !== Object.prototype && prototype !== null) return false
		const keys = Reflect.ownKeys(value)
		return (
			keys.every((key) => {
				if (typeof key !== 'string' || !allowed.has(key)) return false
				const descriptor = Object.getOwnPropertyDescriptor(value, key)
				return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor
			}) && required.every((key) => Object.hasOwn(value, key))
		)
	}, 'Invalid catalog entry')
}

function objectRecordPipe<ValuePipe extends Pipe<unknown, unknown>>(
	valuePipe: ValuePipe,
): Pipe<unknown, Record<string, PipeOutput<ValuePipe>>> {
	return v
		.custom<unknown>(
			(value) => typeof value === 'object' && value !== null && !Array.isArray(value),
			'Must be an object record',
		)
		.pipe((record) => Object.entries(record as Record<string, PipeInput<ValuePipe>>))
		.pipe(v.array(v.tuple([nonblankStringPipe, valuePipe])))
		.pipe((entries) => Object.fromEntries(entries))
}
