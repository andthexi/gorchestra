# Schema package DOX

## Ownership and status

- `libs/schema` is the private ESM `@gorchestra/schema` workspace package. It provides a generic validation-only schema framework with behavior tests; concrete Gorchestra Types or Rules belong in the separate common-language package.
- Keep the public package root as the import surface. Do not add concrete Gorchestra Types or Rules to the generic framework.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config.
- Keep Valleyed declared as `latest`; the workspace override owns its resolved version.
- Add no package-level TypeScript project references or compiler-output policy changes.
