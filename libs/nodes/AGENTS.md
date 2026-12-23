# Nodes package DOX

## Ownership and status

- `libs/nodes` is the private ESM `@gorchestra/nodes` package for reusable Package-exported Nodes and explicit Source acquisition. Implemented usage and current limitations are recorded in the package README.
- Read [package status](README.md), [domain context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/) before implementing a slice.
- The package root is the public import surface. Expose only established behavior and types required by package consumers or other modules.
- `AnyNode` is implemented for Source/resolver/catalog boundaries; preserve precise authored Node inference and native instance validation. Common-language callers reuse its exported `s`; do not change Core under this work.

## Local contracts

- Keep authored Node behavior within the accepted Node and Source/Package contracts recorded in `docs/nodes/CONTEXT.md` and its individual ADRs.
- In the retained protocol layer, `strictObjectPipe` composes a Valleyed object validator with an exact own-key gate that accumulates path-specific errors before field transforms; native Valleyed object pipes retain their optional/default behavior.
- `Node`, `NodeResolver`, and `Source` are behavior-owning classes. `Source` exposes six asynchronous metadata/acquisition methods; `Node.from` is the factory for typed Node definitions and the Node constructor is private.
- `NodeResolver.resolve` selects a Source-owned version and acquires its exact Node; `load` acquires the pinned version without reselecting. Its private success cache is keyed by Source, Package, exact version, and Node name; metadata, selectors, failures, and caller-specific references are not cached.
- Keep configuration registries, references, Source results, catalogs, and Node instances stable after handing them to `NodeResolver`; it validates and retains supplied values rather than making defensive copies.
- A continuation-capable Node exposes one `status: 'pause'` outcome with a shared continuation and nested `pause.type: 'wait' | 'call'` variant; raw and processed continuation values share the declared Schema type.
- Node authors provide reusable Schemas for input, output, error, and continuation values. These validate without transforming payloads; validation failures retain grouped path/message details. Valleyed remains for protocol and outcome-envelope validation.
- Prefer native Valleyed pipes for retained protocol validation; retain custom predicates only for additional validation the native pipes do not express.
- Declare Valleyed as `latest`; shared workspace overrides own its resolved version. Do not add Ajv, schema-export prerequisites or package-specific dependency overrides.
- Organize functionality as modules: `src/node/` owns Node implementation and runtime tests; `src/resolver/` owns resolution/acquisition and unit/integration tests; `src/source/index.ts` owns Source contracts/public metadata types and `src/source/shared.ts` owns private result-validation pipes/tests; `src/protocol/` owns protocol types and shared pipes/tests. Keep `src/index.ts` as the public package facade. Keep one-off Source validator assembly inline in `shared.ts` rather than adding barrel or one-use layering modules.
- Preserve Core-style package conventions, adjusted for Nodes ownership: TypeScript includes source, module tests and `vitest.config.ts` in one project; Vitest disables dotenv loading and uses the established thread-pool convention. Follow [project rules](../../docs/RULES.md) for module layout and test philosophy.
- Do not implement AST/Bindings/composite behavior, production Source loaders or Engine machinery in this package scope. Concrete providers live in separate packages.

## Verification

- Follow the authorized plan's staged checks. Run `pnpm --filter @gorchestra/nodes test` and `pnpm exec tsc -b libs/nodes --pretty false`, then the applicable root gates.
- Root owns declaration-only emit policy; this package owns its distinct `node_modules/.cache/tsc` declaration output and `node_modules/.cache/tsbuildinfo` metadata. Keep source, runtime tests and `vitest.config.ts` in the ordinary checked project; generated files must not appear beside authored source or be staged.
- Nodes internal implementation/tests import their modules through relative source paths; cross-package imports use public package surfaces.
- Keep actual command results and limitations explicit; do not hide failures with dummy tests, skipped checks, broad exclusions or `passWithNoTests`.
- Keep the package README's status and usage synchronized with implemented behavior.
