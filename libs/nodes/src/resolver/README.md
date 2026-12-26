# NodeResolver

NodeResolver acquires executable Nodes from an explicit registry of [Sources](../source/README.md). It does not execute [Node phases](../node/README.md) or own provider catalogs.

Given a configured Source instance:

```ts
import { NodeResolver } from '@gorchestra/nodes'

const resolver = new NodeResolver({ sources: { local: source } })
const selected = await resolver.resolve({ source: 'local', package: 'greetings', node: 'greet' })
if (selected.status === 'failure') throw new Error(selected.error.code)
const loaded = await resolver.load(selected.reference)
```

`resolve` selects a Source-owned version, acquires that exact Node and returns a separate pin. `load` uses the pin without repeating version selection. [Protocol](../protocol/README.md) owns reference syntax.

Resolver's success cache and overlapping exact-acquisition sharing are keyed by Source, Package, exact version and Node name. Failed acquisitions are retried; metadata, selectors and caller pins are not cached. Returning a cached Node does not mutate a caller's pin.

Typed resolve/load inputs require nonblank identifiers and preserve their exact values; reference shape/extra fields are trusted. Source results remain validated at acquisition boundaries. Not-found targets remain precise; malformed/rejected Source operations become safe acquisition failures.

Keep registry, references, Source results and Node instances stable after handoff; Resolver retains supplied values rather than defensively copying them. Provider-specific version/default/catalog rules remain in the [provider documentation](../../../sources/inmemory/README.md).

`index.test.ts` owns cache, retry, identifier and failure-mapping variations. `index.integration.test.ts` covers Source-to-resolver acquisition and retained executable identity; it does not re-test Node phases.
