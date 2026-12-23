# `@gorchestra/source-inmemory`

`@gorchestra/source-inmemory` implements the Nodes `Source` contract with a caller-supplied catalog of Package versions and Nodes.

## Usage

Create Nodes with Schemas, place each real Node instance in the catalog, and register the source with `NodeResolver`:

```ts
import { Node, NodeResolver } from '@gorchestra/nodes'
import { InMemorySource } from '@gorchestra/source-inmemory'
import { s } from '@gorchestra/schema-language'

const greet = Node.from({
	input: s.string(),
	output: s.string(),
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

`InMemorySourceCatalog` maps Package IDs to `versions`, version keys to `nodes`, and Node names to `{ node, description? }` entries. Package, version, and Node descriptions are optional and default to `''`. The constructor validates and materializes the complete catalog using native Valleyed record/object pipes and retains supplied Node identities. Each Package must have at least one validated version, while the catalog and a version's Node map may be empty. Catalog leaves use native `v.instanceOf(Node)` validation.

The Source supports `listPackages`, `getPackage`, `listVersions`, `getVersion`, `listNodes`, and `getNode`. Each returns a Promise of a `SourceResult`: success carries metadata or a Node, not-found is limited to the applicable Package/version/Node target, and failure carries a message. Missing parents take precedence over missing leaves. An existing version with no Nodes lists an empty array; requesting one of its Nodes returns not-found for the Node.

Native records enumerate own enumerable string entries in JavaScript object-key order; inherited, symbol and non-enumerable entries are ignored. Native `v.object` projection/default/property behavior applies. Catalog keys require at least one character and are not trimmed, so whitespace-only keys are accepted; resolver references and Source metadata retain separate nonblank validation. Own `__proto__` preservation/retrievability is not promised. Package metadata advertises the last enumerable own version key in that order as `defaultVersion`. Omitting the selector to `getVersion` chooses that same key; a supplied selector matches an own version key exactly and never falls back. `listNodes` and `getNode` require an exact version. Resolver selection and pinned loading acquire Nodes without executing their behavior; metadata browsing does not import code or execute Nodes. Keep the catalog and Node instances stable after handing them to the Source.

The provider implementation and companion tests are descriptively named siblings under `src/`; `src/index.ts` remains its public facade. Internal provider tests use relative imports for provider-owned modules; cross-package Nodes imports remain public package imports.

See [provider context](../../../docs/sources/inmemory/CONTEXT.md), [shared Nodes context](../../../docs/nodes/CONTEXT.md), and the [Source and resolver contracts](../../../libs/nodes/README.md).

The provider uses Nodes' shared `AnyNode` representation so heterogeneous, precisely inferred `Node.from` values are accepted without caller-side generic casts. Its native `v.instanceOf(Node)` catalog admission, exact acquisition, and supplied Node identities remain unchanged. Examples and tests reuse the shared language's exported `s`. Keep provider implementation helpers private unless another module actually needs them.

## Verification

Run the package's tests and TypeScript project check from the repository root:

```sh
pnpm --filter @gorchestra/source-inmemory test
pnpm exec tsc -b libs/sources/inmemory --pretty false
```

Root `tsconfig.json` owns declaration-only emit policy; Core, Nodes and InMemorySource remain in the full static/type/output graph. The approved Source PR runtime gate runs the complete Nodes and InMemorySource suites and excludes all Core runtime tests locally; shared static/build/security/dependency checks and required exact-head CI are not waived.
