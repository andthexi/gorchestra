# Nodes package DOX

## Ownership and status

- `libs/nodes` is the private ESM `@gorchestra/nodes` package for reusable Package-exported Nodes and explicit Source acquisition. Implemented usage and current limitations are recorded in the package README.
- Read [package status](README.md), [domain context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/) before implementing a slice.
- The package root is the public import surface. Expose only established behavior and types required by package consumers or other modules.

## Local contracts

- Keep authored Node behavior within the accepted Node and Source/Package contracts recorded in `docs/nodes/CONTEXT.md` and its individual ADRs.
- `strictObjectPipe` composes a Valleyed object validator with an exact own-key gate that accumulates path-specific errors before field transforms; the native object pipe retains optional/default behavior.
- `Node`, `NodeResolver`, and `Source` are behavior-owning classes; `Source` is abstract and requires the six asynchronous metadata and acquisition methods (`listPackages`, `getPackage`, `listVersions`, `getVersion`, `listNodes`, and `getNode`), while `Node.from` is the inference convenience factory and the `Node` constructor is TypeScript-private without an additional runtime token gate. Use JavaScript `#` members for private fields and methods; TypeScript-private constructors remain the exception.
- `Source` returns operation-specific `SourceResult` values. `NodeResolver.resolve` selects a version through `getVersion`, acquires the exact Node through `getNode`, and pins the returned version; `load` acquires that pinned version without reselecting. Its private success cache is keyed by Source, Package, exact version, and Node name; metadata, selectors, failures, and caller-specific references are not cached.
- Keep configuration registries, references, Source results, catalogs, Node instances, and Package export maps stable after handing them to `NodeResolver`; it validates and retains supplied values rather than making defensive copies.
- A continuation-capable Node exposes one `status: 'pause'` outcome with a shared continuation and nested `pause.type: 'wait' | 'schedule' | 'call'` variant; schedule duration is positive finite milliseconds. Node owns `prepare`, `execute` and `settle`; authored callback remains `run`. Raw continuation input and settled output retain their Pipe contracts.
- Node authors provide valid definitions and actual Valleyed Pipes; `Node.from` infers the authored definition types and compiles Pipes directly, allowing native compile errors to propagate. It is not a runtime construction validator; Node phases validate values at the declared runtime boundaries. Nodes owns its small Result union and has no Core package dependency.
- Prefer native Valleyed pipes for scalar, shape, and record validation; retain custom predicates only for additional domain validation the native pipes do not express.
- Declare Valleyed as `latest`; shared workspace overrides own its resolved version. Do not add Ajv, schema-export prerequisites or package-specific dependency overrides.
- Organize functionality as modules: `src/node/` owns the thin Node class bundler, phase wrappers, outcome handling, shared node types, and their runtime tests; `src/resolver/` owns resolution/acquisition and its unit/integration tests; `src/source/` owns Source contracts and result validation; `src/protocol/` owns shared protocol pipes and their runtime tests. Keep `src/index.ts` as the public package facade.
- Preserve Core-style package conventions, adjusted for Nodes ownership: TypeScript includes source, module tests and `vitest.config.ts` in one project; Vitest disables dotenv loading and uses the established thread-pool convention. Follow [project rules](../../docs/RULES.md) for module layout and test philosophy.
- Do not implement AST/Bindings/composite behavior, production Source loaders or Engine machinery in this package scope. Concrete Source providers live in separate packages.

## Verification

- Follow the authorized plan's staged checks. Run `pnpm --filter @gorchestra/nodes test` and `pnpm exec tsc -b libs/nodes --pretty false`, then the applicable root gates.
- Root owns declaration-only emit policy; this package owns its distinct `node_modules/.cache/tsc` declaration output and `node_modules/.cache/tsbuildinfo` metadata. Keep source, runtime tests and `vitest.config.ts` in the ordinary checked project. Do not create compiler-generated siblings beside authored source or tool configs, import or export cache outputs, or stage generated artifacts. Nodes and InMemorySource internal implementation/tests use relative imports for their own package; cross-package imports use public package surfaces.
- Keep actual command results and limitations explicit; do not hide failures with dummy tests, skipped checks, broad exclusions or `passWithNoTests`.
- Keep the package README's status and usage synchronized with implemented behavior.
