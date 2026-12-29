# Nodes package DOX

## Local work

- Start at the [package guidance](README.md), [Nodes context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/). Keep work instructions here.
- Nodes production and tests consume validation through `@gorchestra/schema-language` only. Concrete Types/Rules are separately owned; do not create substitutes or request catalog additions without specific operator authorization.
- Node changes: qualify precise authoring, broad Node assignment, protected subclasses, detached phases, argument/field presence and fresh receiving reads. Use real native validators to prove Node delegation, not to duplicate their matrices.
- Shared references and schemas live in `src/types.ts`. Resolution owns Source wrapper validation/error classification and Resolver selection/cache/failure mapping. Keep their unit tests guarded in `resolution/source.ts` and `resolution/resolver.ts`; test their additions rather than repeating Schema validation matrices.
- Preserve existing acquisition semantics when synchronizing Node consumer types. Do not expand this work into full NodeContract builders, Sequence/Bindings, production loaders or Engine/Store implementation.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

Then run applicable root gates. [Parent library guidance](../AGENTS.md) and [project rules](../../docs/RULES.md) own shared checks and conventions.

## Module index

- [`src/node/index.ts`](src/node/index.ts) — Node authoring, phases and receiving.
- [`src/resolution/source.ts`](src/resolution/source.ts) — Source wrapper and its in-source tests.
- [`src/resolution/resolver.ts`](src/resolution/resolver.ts) — acquisition/cache and its in-source tests.
- [`src/types.ts`](src/types.ts) — shared types and reference schemas.
