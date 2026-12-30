# @gorchestra/source-inmemory

InMemorySource implements the [Source](../../nodes/src/source/README.md) interface with a caller-supplied catalog of Package versions and executable Nodes.

## Usage

```ts
import { Node } from '@gorchestra/nodes'
import { InMemorySource } from '@gorchestra/source-inmemory'
import { s } from '@gorchestra/schema-language'

const greet = Node.from({
	output: s.string(),
	run: () => ({ status: 'success', value: 'Hello!' }),
})
const source = new InMemorySource({
	greetings: {
		description: 'Greeting Nodes',
		versions: {
			'1.0.0': { nodes: { greet: { description: 'Create a greeting', node: greet } } },
		},
	},
})
const selected = await source.getVersion('greetings')
if (selected.status !== 'success') throw new Error('Version selection failed')
const acquired = await source.getNode('greetings', selected.value.version, 'greet')
```

[Node](../../nodes/src/node/README.md) owns executable authoring/phases; [NodeResolver](../../nodes/src/resolver/README.md) owns registry-based selection and pins.

## Catalog and lookup

`InMemorySourceCatalog` maps Package IDs to `versions`, version keys to `nodes`, and Node names to `{ node, description? }` entries. Descriptions default to empty strings. Each Package needs at least one validated own version; the root catalog and a version's Node map may be empty. The constructor materializes the catalog and retains supplied Node identities. Invalid catalog construction throws a Valleyed `PipeError`.

Keys need at least one character and are not trimmed. Version selection uses enumerable own string keys in JavaScript object-key order: the last key is advertised as `defaultVersion` and selected when the selector is omitted. A supplied selector matches an own version exactly and never falls back. Exact Node lookup does not choose a replacement version. Own `__proto__` preservation/retrievability is not promised.

Missing parents take precedence over missing leaves. An existing empty version lists no Nodes; lookup within it returns Node not-found. [Source](../../nodes/src/source/README.md) owns result envelopes and operation-specific targets.

Catalog construction, browsing and acquisition do not execute Node behavior. Callers keep catalog and Node instances stable after handoff.

## Tests and verification

Provider unit tests own catalog/default/selection/lookup variations. Integration tests prove heterogeneous catalog Nodes and public Source/Resolver acquisition. Dependency guarantees remain with their modules.

```sh
pnpm --filter @gorchestra/source-inmemory test
pnpm exec tsc -b libs/sources/inmemory --pretty false
```

See [agent guidance](AGENTS.md) for the authorized Source gate and [provider context](../../../docs/sources/inmemory/CONTEXT.md) for domain relationships.
