# Nodes package DOX

## Local work

- Start at the [package guidance](README.md), [Nodes context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/). Keep work instructions here.
- Consume value Schemas through `@gorchestra/schema-language`. Native `@gorchestra/schema` authoring APIs are permitted only for NodeContract's runtime-bound reference Schema; do not widen this exception. Concrete Types/Rules remain separately owned.
- Keep public Node lifecycle and NodeContract checks in the companion `src/nodes/node.test.ts` and `src/nodes/contract.test.ts` files so implementation modules do not import their consumers for testing. Private unit checks may remain guarded in their owning modules. Construct successful prefixes through real admit/prepare/execute/fulfill methods; use real catalog Schemas and external host lookup fixtures without repeating dependency matrices. Preserve existing projection and detached-call assertions.
- Lifecycle contexts are admit → prepare → execute → fulfill → attest, with successful prior results and explicit resolver/request data. Derive `RunContext` from `ExecuteContext`, never the reverse; its input is the prepared projection, its turn is direct data, and child lookup is independent. Lifecycle failures stop the chain; valid domain errors and pauses still fulfill, but pauses do not attest.
- Processed fields may normalize missing and own undefined. Retain raw request/outcome evidence separately, reject concrete omitted-channel values and keep caller attestation projections erased rather than typed as producer outputs.
- Reference DTOs and shape validation belong to schema-language's `types/node.ts`. `src/types.ts` retains the shared aliases to `s.node()` and `s.pinnedNode()`; do not duplicate their validation or import Nodes from the lower-level catalog. Resolution owns Source wrapper validation/error classification and Resolver metadata resolution, exact loading, acquisition caching and failure mapping. Qualify that resolve never acquires Nodes, pins reject mismatched metadata and overlapping load calls share acquisition. Keep their unit tests guarded in `resolution/source.ts` and `resolution/resolver.ts`; test their additions rather than repeating Schema validation matrices.
- NodeContract preflight establishes reference shape and version metadata only, never Node existence/acquisition, declaration compatibility or guarantees. Its resolver-bound description tag is `node-contract`, distinct from the catalog's shape-only `node` tag; do not restore it as a catalog Node Schema. Its synchronous call builder retains Schema descriptions and raw input without validation or acquisition. Node restoration uses the matching language and explicit resolver; Engine checkpoints/recovery, committed child-read integration, Sequence/Bindings and production loaders remain separate work.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

Then run applicable root gates. [Parent library guidance](../AGENTS.md) and [project rules](../../docs/RULES.md) own shared checks and conventions.

## Module index

- [`src/nodes/node.ts`](src/nodes/node.ts) — Node authoring and phases; public lifecycle checks live in [`node.test.ts`](src/nodes/node.test.ts).
- [`src/nodes/context.ts`](src/nodes/context.ts) — lifecycle contexts and the derived authored RunContext.
- [`src/nodes/outcomes.ts`](src/nodes/outcomes.ts) — domain outcomes, pauses and lifecycle failures.
- [`src/nodes/contract.ts`](src/nodes/contract.ts) — NodeContract authoring, reference resolution and description-only request building; public checks live in [`contract.test.ts`](src/nodes/contract.test.ts).
- [`src/resolution/source.ts`](src/resolution/source.ts) — Source wrapper and its in-source tests.
- [`src/resolution/resolver.ts`](src/resolution/resolver.ts) — metadata resolution, exact acquisition/cache and its in-source tests.
- [`src/types.ts`](src/types.ts) — shared types and reference schemas.
