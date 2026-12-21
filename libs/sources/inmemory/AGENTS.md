# InMemorySource package DOX

## Ownership and status

- This private ESM `@gorchestra/source-inmemory` package implements a concrete provider for the shared Nodes `Source` contract.
- Read [implemented usage](README.md), [provider context](../../../docs/sources/inmemory/CONTEXT.md), and the shared [Nodes context](../../../docs/nodes/CONTEXT.md) before changing provider behavior.
- `src/index.ts` is the public package facade; expose only `InMemorySource` and its catalog input type.

## Local contracts

- The constructor validates and retains the caller-supplied catalog with Valleyed. Every Package has at least one version; the root catalog and each version's Node map may be empty. Omitted descriptions default to empty strings.
- Own enumerable catalog keys define identifiers and listing order. An omitted version selector chooses the last version key in JavaScript object-key order; a supplied selector matches an own key exactly. Exact Node lookup does not select another version.
- Keep actual established Node instances by identity. Construction and metadata browsing do not execute Node behavior; callers keep the catalog and Node instances stable after handoff.
- Keep the package's real runtime tests and `vitest.config.ts` in its TypeScript project. Follow shared package and quality-gate contracts in [`libs/AGENTS.md`](../../AGENTS.md).

## Verification

- Use the authorized plan's staged checks and the package's focused tests: `pnpm --filter @gorchestra/source-inmemory test` and `pnpm exec tsc -b libs/sources/inmemory --pretty false`, followed by applicable root checks.
- Project-reference verification emits declarations only to this package's `node_modules/.cache/tsc`, with build metadata under `node_modules/.cache/tsbuildinfo`. Keep source, runtime tests and `vitest.config.ts` in the ordinary checked project. Do not create compiler-generated siblings beside authored source or tool configs, import or export cache outputs, or stage generated artifacts. Source verification does not authorize changes to Core or another effort's compiler policy.
- Keep package README usage and provider context synchronized with implemented behavior.
