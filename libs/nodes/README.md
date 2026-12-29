# @gorchestra/nodes

Private ESM package for authored executable Nodes and explicit Source acquisition.

## Module documentation

Each functionality owns its implemented usage and contracts:

- [Nodes](src/nodes/index.ts) — Node authoring, phases and NodeContract.
- [Lifecycle contexts](src/nodes/context.ts) — stage results, execution input and the authored RunContext.
- [Resolution](src/resolution/index.ts) — Source result admission, selection, exact loading and acquisition caching.
- [Shared types](src/types.ts) — references and validation diagnostics; [Node types](src/nodes/types.ts) own outcomes, requests and child lookup.

The public import surface is `@gorchestra/nodes`. Consumers use the concrete [schema language](../schema-language/README.md) for validation and a [Source provider](../sources/inmemory/README.md) for acquisition. The [Nodes context](../../docs/nodes/CONTEXT.md) owns domain language and relationships.

NodeContract supplies reference-Schema and request-building APIs. Other lifecycle-context wiring, Sequence/Bindings and Engine lifecycle implementation remain separate work.

## Execution and authored run contexts

`Node.execute` receives `ExecuteContext`: the original request, successful acceptance/preparation results and execution services. `execution.turn` is a value, not a getter.

The authored callback receives a separate `RunContext`, derived from `ExecuteContext`. Its `getInput()` reads the authoritative `prepare.input`; `getTurn()` returns `execution.turn`; and `getChildOutcome()` delegates to the supplied lookup while preserving its receiver and result. Raw request data and earlier-stage evidence are not exposed through this view. The lookup signature is independent of both contexts.

This integration does not implement accept/fulfill/attest methods or committed child-result retrieval. The remaining lifecycle contexts are type definitions only.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

See [agent guidance](AGENTS.md) for local work and [project rules](../../docs/RULES.md) for shared conventions.
