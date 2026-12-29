# Nodes package DOX

## Local work

- Start at the [package guidance](README.md), [Nodes context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/). Keep work instructions here.
- Consume value Schemas through `@gorchestra/schema-language`. NodeContract alone may import native `@gorchestra/schema` authoring APIs to construct its runtime-bound acquisition Schema; do not widen this exception to other Nodes code or add a catalog factory. Concrete Types/Rules remain separately owned.
- Node changes: qualify precise authoring, broad Node assignment, protected subclasses, detached phases, argument/field presence and fresh receiving reads. Keep phase unit tests guarded in `src/nodes/node.ts`, using real native validators and explicit host contexts without duplicating dependency matrices.
- `ExecuteContext` in `src/nodes/context.ts` owns lifecycle execution input. Derive the authored `RunContext` from it, never the reverse; `Node.execute` builds its narrow getter/lookup view from prepared input and the direct turn value. Child lookup is an independent type in `src/nodes/types.ts`; other lifecycle contexts remain unwired.
- Shared references and schemas live in `src/types.ts`. Resolution owns Source wrapper validation/error classification and Resolver selection/cache/failure mapping. Keep their unit tests guarded in `resolution/source.ts` and `resolution/resolver.ts`; test their additions rather than repeating Schema validation matrices.
- NodeContract preflight establishes shape/acquisition/exact identity only, never declaration compatibility or guarantees. Its synchronous call builder retains the contract and raw input without validation or acquisition. Node/Engine contract checkpoints, committed child-read replacement, persistence restoration, Sequence/Bindings and production loaders remain separate work.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

Then run applicable root gates. [Parent library guidance](../AGENTS.md) and [project rules](../../docs/RULES.md) own shared checks and conventions.

## Module index

- [`src/nodes/node.ts`](src/nodes/node.ts) — Node authoring, phases and guarded in-source tests.
- [`src/nodes/context.ts`](src/nodes/context.ts) — lifecycle contexts and the derived authored RunContext.
- [`src/nodes/contract.ts`](src/nodes/contract.ts) — NodeContract authoring, reference acquisition, description-only request building and guarded in-source tests.
- [`src/resolution/source.ts`](src/resolution/source.ts) — Source wrapper and its in-source tests.
- [`src/resolution/resolver.ts`](src/resolution/resolver.ts) — acquisition/cache and its in-source tests.
- [`src/types.ts`](src/types.ts) — shared types and reference schemas.
