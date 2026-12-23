# Nodes package DOX

## Ownership and status

- `libs/nodes` is the private ESM `@gorchestra/nodes` package for reusable Package-exported Nodes and explicit Source acquisition. Implemented usage and current limitations are recorded in the package README.
- Read [package status](README.md), [domain context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/) before implementing a slice.
- The package root is the public import surface. Expose only established behavior and types required by package consumers or other modules.

## Local contracts

- Keep authored Node behavior within the accepted Node and Source/Package contracts recorded in `docs/nodes/CONTEXT.md` and its individual ADRs.
- `strictObjectPipe` composes a Valleyed object validator with an exact own-key gate that accumulates path-specific errors before field transforms; the native object pipe retains optional/default behavior.
- `Node`, `NodeResolver`, and `Source` are behavior-owning classes; `Source` is abstract and requires `resolve` and `load`, while `Node.from` is the factory for typed Node definitions and the `Node` constructor is private.
- Keep configuration registries, references, Source results, and Package export maps stable after handing them to `NodeResolver`; it validates and retains supplied values rather than making defensive copies.
- A continuation-capable Node exposes one `status: 'pause'` outcome with a shared continuation and nested `pause.type: 'wait' | 'schedule' | 'call'` variant; schedule duration is positive finite milliseconds. Node owns `prepare`, `execute` and `settle`; authored callback remains `run`. Raw continuation input and settled output retain their Pipe contracts.
- Node authors provide valid definitions and actual Valleyed Pipes; `Node.from` compiles them directly and allows native compile errors to propagate, while Node execution validates values at the declared runtime boundaries.
- Prefer native Valleyed pipes for scalar and shape validation; retain custom predicates only for additional validation the native pipes do not express, and retain handwritten guards only for descriptor, prototype, or exact-record safety that has no equivalent native pipe.
- Declare Valleyed as `latest`; shared workspace overrides own its resolved version. Do not add Ajv, schema-export prerequisites or package-specific dependency overrides.
- Organize functionality as modules: `src/node/` owns Node implementation and its runtime tests; `src/resolver/` owns resolution/acquisition and its unit/integration tests; `src/protocol/` owns shared protocol pipes and their runtime tests. Keep `src/index.ts` as the public package facade.
- Preserve Core-style package conventions, adjusted for Nodes ownership: TypeScript includes source, module tests and `vitest.config.ts` in one project; Vitest disables dotenv loading and uses the established thread-pool convention. Follow [project rules](../../docs/RULES.md) for module layout and test philosophy.
- Do not implement AST/Bindings/composite behavior, discovery metadata, production Source loaders or Engine machinery in this package scope.

## Verification

- Follow the authorized plan's staged checks. Run `pnpm --filter @gorchestra/nodes test` and `pnpm exec tsc -b libs/nodes --pretty false`, then the applicable root gates.
- `vitest.config.ts` is authored source included in the Nodes TypeScript project. Do not retain compiler-emitted `vitest.config.js`, `vitest.config.d.ts` or `vitest.config.js.map` under the package root; remove only these generated outputs when encountered, and verify typechecking does not recreate them.
- Keep actual command results and limitations explicit; do not hide failures with dummy tests, skipped checks, broad exclusions or `passWithNoTests`.
- Keep the package README's status and usage synchronized with implemented behavior.
