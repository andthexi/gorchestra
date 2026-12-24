# Nodes package DOX

## Ownership and status

- `libs/nodes` is the private ESM `@gorchestra/nodes` package for reusable Package-exported Nodes and explicit Source acquisition. Implemented usage and current limitations are recorded in the package README.
- Read [package status](README.md), [domain context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/) before implementing a slice.
- The package root is the public import surface. Expose only established behavior and types required by package consumers or other modules.
- `AnyNode` is the erased Node type for Source/resolver/catalog boundaries; preserve precise `Node.from` inference and native `v.instanceOf(Node)` admission.

## Local contracts

- `Node`, `NodeResolver`, and `Source` are behavior-owning classes. Use JavaScript `#` members for private fields and methods; TypeScript-private constructors are the exception. `Node.from` is an inference factory and does not add a runtime construction gate.
- Node authors provide reusable Schemas for input, output, error and continuation values. Successful validation returns the Schema's output value, which may differ from its submitted value; Node phases pass transformed values forward using the declared contract type. Validation failures retain grouped path/message errors; Valleyed remains responsible for protocol and outcome-envelope validation.
- Node owns the `prepare`, `execute` and `settle` phases; the authored callback is `run`. Pause variants are wait, scheduled duration, or keyed child call. Engine owns host lifecycle and execution evidence.
- `Source` is abstract and requires six asynchronous metadata/acquisition methods. `NodeResolver.resolve` selects a Source-owned version and acquires that exact Node; `load` uses the pinned version without reselecting. Its private success cache is keyed by Source, Package, exact version and Node name; failures, metadata, selectors and caller-specific references are not cached.
- Keep configuration registries, references, Source results, catalogs, Package export maps and Node instances stable after handing them to `NodeResolver`; it retains supplied values rather than defensively copying them. Typed `resolve` and `load` calls validate only nonblank identifier strings and preserve their exact values; reference shape and extra keys are trusted. Source results and unknown outcome-boundary references retain their protocol pipes.
- Use native Valleyed pipes for protocol, Source result and outcome-envelope validation; custom predicates only add domain predicates not expressed natively. `AnyNode` uses native `v.instanceOf(Node)` without a marker or constructor token.
- Declare Valleyed as `latest`; shared workspace overrides own its resolved version. Do not add Ajv, schema-export prerequisites or package-specific dependency overrides.
- Organize functionality as modules: `src/node/` owns Node phases, outcome validation, shared types and runtime tests; `src/resolver/` owns resolution/acquisition and unit/integration tests; `src/source/` owns Source contracts and result validation; `src/protocol/` owns protocol pipes and runtime tests. Keep `src/index.ts` as the package facade.
- TypeScript includes source, runtime tests and `vitest.config.ts` in one package project. Follow [project rules](../../docs/RULES.md) for module layout, minimal exports and behavior-focused testing.
- Do not implement AST/Bindings/composite behavior, production Source loaders or Engine machinery here. Concrete providers live in separate packages.

## Verification

- Run `pnpm --filter @gorchestra/nodes test` and `pnpm exec tsc -b libs/nodes --pretty false`, then applicable root gates.
- Package declaration output and build metadata stay in distinct package-local `node_modules/.cache` paths. Keep generated artifacts out of authored source and Git.
- Nodes internal implementation/tests use relative source imports; cross-package imports use public package surfaces.
- Keep actual command results and limitations explicit; do not hide failures with dummy tests, skips, broad exclusions or `passWithNoTests`.
- Keep the package README synchronized with implemented behavior.
