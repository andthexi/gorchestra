# Nodes package DOX

## Local work

- Start at the [module index](README.md), [Nodes context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/). Module READMEs own implemented contracts; keep work instructions here.
- Nodes production and tests consume validation through `@gorchestra/schema-language` only. Concrete Types/Rules are separately owned; do not create substitutes or request catalog additions without specific operator authorization.
- Node changes: qualify precise authoring, broad Node assignment, protected subclasses, detached phases, argument/field presence and fresh receiving reads. Use real native validators to prove Node delegation, not to duplicate their matrices.
- Protocol owns detailed reference/child/exact-record variations. Source owns result admission. Resolver owns acquisition/cache/failure mapping; integration tests cover new interactions and executable identity.
- Preserve existing acquisition semantics when synchronizing Node consumer types. Do not expand this work into full NodeContract builders, Sequence/Bindings, production loaders or Engine/Store implementation.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

Then run applicable root gates. [Parent library guidance](../AGENTS.md) and [project rules](../../docs/RULES.md) own shared checks and conventions.

## Module index

- [`src/node/README.md`](src/node/README.md) — Node authoring, phases and receiving.
- [`src/protocol/README.md`](src/protocol/README.md) — references and child envelopes.
- [`src/source/README.md`](src/source/README.md) — provider interface/result admission.
- [`src/resolver/README.md`](src/resolver/README.md) — selection, exact acquisition and cache.
