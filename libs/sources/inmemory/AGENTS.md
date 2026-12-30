# InMemorySource package DOX

## Local work

- Read [provider usage](README.md), [provider context](../../../docs/sources/inmemory/CONTEXT.md) and the [Source contract](../../nodes/src/source/README.md) before changes.
- `src/index.ts` exposes `InMemorySource` and its catalog input type. Preserve caller-supplied Node identities and keep acquisition/browsing separate from authored execution.
- Test provider additions: catalog admission/defaults, exact/omitted version selection, empty catalogs/listings and provider lookup precedence. Source-result, Node and Valleyed behavior remain with their owners.
- Provider integration tests cover the catalog → Source → Resolver interaction, not complete dependency matrices.

## Verification

```sh
pnpm --filter @gorchestra/source-inmemory test
pnpm exec tsc -b libs/sources/inmemory --pretty false
```

Follow the authorized Source runtime gate and applicable root checks. [Sources guidance](../AGENTS.md) and [library guidance](../../AGENTS.md) own inherited workspace/build rules.
