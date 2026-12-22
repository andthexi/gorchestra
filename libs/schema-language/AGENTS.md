# Schema language package DOX

## Ownership and status

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package for shared Gorchestra schema Types and Rules. Its public facade composes the generic framework from `@gorchestra/schema`.
- Keep the package root as the public import surface and depend on `@gorchestra/schema` through the workspace package, not sibling source paths.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config.
- Keep this package separate from Nodes and Core; add no package-level TypeScript project references or compiler-output policy changes.
