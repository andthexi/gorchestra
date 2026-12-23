# InMemorySource package DOX

## Ownership and status

- This private ESM `@gorchestra/source-inmemory` package implements a concrete provider for the shared Nodes `Source` contract.
- Read [implemented usage](README.md), [provider context](../../../docs/sources/inmemory/CONTEXT.md), and the shared [Nodes context](../../../docs/nodes/CONTEXT.md) before changing provider behavior.
- `src/index.ts` is the public package facade; expose only `InMemorySource` and its catalog input type.
- The implemented provider uses shared `AnyNode` from Nodes and imports common contracts through schema-language's exported `s`. Preserve catalog and acquisition behavior, and keep provider helpers private.

## Local contracts

- The constructor validates and materializes the caller-supplied catalog with Valleyed. Every Package has at least one validated own enumerable version; the root catalog and each version's Node map may be empty. Omitted descriptions default to empty strings. `AnyNode` is the shared type for all catalog Node entries and acquisitions; direct `Node.from` inference remains precise.
- Native records use enumerable own string keys; symbols, non-enumerable and inherited entries are ignored. Native object projection/default/property behavior applies, and an own `__proto__` key is not promised preserved or retrievable. Catalog keys require at least one character but are not trimmed; resolver references and Source metadata retain separate nonblank validation.
- Native `v.instanceOf(Node)` validates Node values. Catalog materialization preserves supplied Node identities; construction and metadata browsing do not execute Node behavior. Callers keep catalog and Node instances stable after handoff.
- The implementation and companion tests are named siblings under `src/`; `src/index.ts` remains the public package facade. Provider-owned imports are relative; imports from `@gorchestra/nodes` remain package-boundary imports. Catalog state uses JavaScript private fields.
- Keep the package's real runtime tests and `vitest.config.ts` in its TypeScript project. Follow shared package and quality-gate contracts in [`libs/AGENTS.md`](../../AGENTS.md).

## Verification

- Use the authorized plan's staged checks and the package's focused tests: `pnpm --filter @gorchestra/source-inmemory test` and `pnpm exec tsc -b libs/sources/inmemory --pretty false`, followed by applicable root checks.
- Root owns declaration-only emit policy; this package owns its distinct `node_modules/.cache/tsc` declaration output and `node_modules/.cache/tsbuildinfo` metadata. Keep source, runtime tests and `vitest.config.ts` in the ordinary checked project. Do not create compiler-generated siblings beside authored source or tool configs, import or export cache outputs, or stage generated artifacts.
- The package declares source/tests/tool config in its own TypeScript project and participates in the root `tsconfig.json` project-reference list; project references are not inherited.
- Keep package README usage and provider context synchronized with implemented behavior.
