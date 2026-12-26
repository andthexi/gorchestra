# @gorchestra/nodes

Private ESM package for authored executable Nodes and explicit Source acquisition.

## Module documentation

Each functionality owns its implemented usage and contracts:

- [Node](src/node/README.md) — optional value declarations, Promise phases and contract-aware child receiving.
- [Protocol](src/protocol/README.md) — exact references and child-request envelopes.
- [Source](src/source/README.md) — provider metadata and acquisition interface.
- [NodeResolver](src/resolver/README.md) — Source selection, exact loading and acquisition caching.

The public import surface is `@gorchestra/nodes`. Consumers use the concrete [schema language](../schema-language/README.md) for validation and a [Source provider](../sources/inmemory/README.md) for acquisition. The [Nodes context](../../docs/nodes/CONTEXT.md) owns domain language and relationships.

Full NodeContract acquisition/call-building APIs, Sequence/Bindings and Engine lifecycle implementation are not implemented by this package.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

See [agent guidance](AGENTS.md) for local work and [project rules](../../docs/RULES.md) for shared conventions.
