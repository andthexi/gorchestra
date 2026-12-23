# Schema language package DOX

## Ownership and status

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package for shared Gorchestra schema Types and Rules. Its public facade composes the generic framework from `@gorchestra/schema`.
- The package root exports only `language`; consumers call its `compile()` method and may retain that inferred result locally. Keep the assembled Type catalog private. Depend on `@gorchestra/schema` through the workspace package, not sibling source paths.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep this package separate from Nodes and Core. It references `@gorchestra/schema` for ordinary dependency-safe checking. Root owns declaration-only policy; keep output and build metadata in this package's own `node_modules/.cache`.
