# Nodes package DOX

## Ownership and status

- `libs/nodes` is the private ESM `@gorchestra/nodes` package for reusable Package-exported Nodes and explicit Source acquisition. Implemented usage and current limitations are recorded in the package README.
- Read [package status](README.md), [domain context](../../docs/nodes/CONTEXT.md) and relevant [ADRs](../../docs/nodes/adr/) before implementing a slice.
- The package root is the public import surface. Expose only established behavior and types required by package consumers or other modules.

## Local contracts

- Keep authored Node behavior within the accepted Node and Source/Package contracts recorded in `docs/nodes/CONTEXT.md` and its individual ADRs.
- Declare Valleyed as `latest`; shared workspace overrides own its resolved version. Do not add Ajv, schema-export prerequisites or package-specific dependency overrides.
- Preserve Core-style package conventions, adjusted for Nodes ownership: TypeScript includes source, neighboring tests and `vitest.config.ts` in one project; Vitest disables dotenv loading and uses the established thread-pool convention.
- Do not implement AST/Bindings/composite behavior, discovery metadata, production Source loaders or Engine machinery in this package scope.

## Verification

- Follow the authorized plan's staged checks. Run `pnpm --filter @gorchestra/nodes test` and `pnpm exec tsc -b libs/nodes --pretty false`, then the applicable root gates.
- `vitest.config.ts` is authored source included in the Nodes TypeScript project. Do not retain compiler-emitted `vitest.config.js`, `vitest.config.d.ts` or `vitest.config.js.map` under the package root; remove only these generated outputs when encountered, and verify typechecking does not recreate them.
- Keep actual command results and limitations explicit; do not hide failures with dummy tests, skipped checks, broad exclusions or `passWithNoTests`.
- Keep the package README's status and usage synchronized with implemented behavior.
