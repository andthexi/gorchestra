# `@gorchestra/source-inmemory`

`@gorchestra/source-inmemory` implements the Nodes `Source` contract with a caller-supplied catalog of Package versions and established Nodes.

## Usage

Create Nodes with Valleyed Pipes, place each real Node instance in the catalog, and register the source with `NodeResolver`:

```ts
import { Node, NodeResolver } from '@gorchestra/nodes'
import { InMemorySource } from '@gorchestra/source-inmemory'
import { v } from 'valleyed'

const greet = Node.from({
	input: v.string(),
	output: v.string(),
	run: ({ getInput }) => ({ status: 'success', value: `Hello, ${getInput()}!` }),
})

const source = new InMemorySource({
	greetings: {
		description: 'Greeting Nodes',
		versions: {
			'1.0.0': {
				nodes: {
					greet: { description: 'Create a greeting', node: greet },
				},
			},
		},
	},
})
const resolver = new NodeResolver({ sources: { local: source } })
const selected = await resolver.resolve({ source: 'local', package: 'greetings', node: 'greet' })
if (selected.status === 'failure') throw new Error(selected.error.code)

const pinned = await resolver.load(selected.reference)
if (pinned.status === 'failure') throw new Error(pinned.error.code)
```

`InMemorySourceCatalog` maps Package IDs to `versions`, version keys to `nodes`, and Node names to `{ node, description? }` entries. Package, version, and Node descriptions are optional and default to `''`. The constructor validates the complete catalog and retains established Node instances; each Package must have at least one version, while the catalog and a version's Node map may be empty.

The Source supports `listPackages`, `getPackage`, `listVersions`, `getVersion`, `listNodes`, and `getNode`. Each returns a Promise of a `SourceResult`: success carries metadata or a Node, not-found is limited to the applicable Package/version/Node target, and failure carries a message. Missing parents take precedence over missing leaves. An existing version with no Nodes lists an empty array; requesting one of its Nodes returns not-found for the Node.

Listings use own enumerable keys in JavaScript object-key order. Package metadata advertises the last own version key in that order as `defaultVersion`. Omitting the selector to `getVersion` chooses that same key; a supplied selector matches an own version key exactly and never falls back. `listNodes` and `getNode` require an exact version. Resolver selection and pinned loading acquire Nodes without executing their behavior; metadata browsing does not import code or execute Nodes. Keep the catalog and Node instances stable after handing them to the Source.

See [provider context](../../../docs/sources/inmemory/CONTEXT.md), [shared Nodes context](../../../docs/nodes/CONTEXT.md), and the [Source and resolver contracts](../../../libs/nodes/README.md).

## Verification

Run the package's tests and TypeScript project check from the repository root:

```sh
pnpm --filter @gorchestra/source-inmemory test
pnpm exec tsc -b libs/sources/inmemory --pretty false
```
