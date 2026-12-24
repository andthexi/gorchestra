# Schema package DOX

## Ownership and status

- `libs/schema` is the private ESM `@gorchestra/schema` workspace package. It provides a generic validation-only schema framework with behavior tests; concrete Gorchestra Types or Rules belong in the separate common-language package.
- Keep the public package root as the import surface. Do not add concrete Gorchestra Types or Rules to the generic framework.
- Codec callbacks are author-owned synchronous representation functions. Language registers keyed codecs without a default; encoding requires an explicit key and decoding uses the recorded key after validating the external envelope. Construction, description, restoration, and value validation never implicitly call codecs.
- Preserve explicit undefined argument positions and own record values through authored descriptions and restoration; optional list members are legal. Do not normalize arguments to satisfy JSON transport. Storage and transport owners explicitly encode ordinary values or Schema AST data outside validation.
- Follow the accepted [unified validator compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md). Authored definition callbacks return validators; the framework wraps them in Schemas for public compilation. Explicit generic authoring signatures preserve the existing Schema value through generated Rule methods. Apply minimal exports to all specialist modules without a second framework facade.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep Valleyed declared as `latest`; the workspace override owns its resolved version.
- Keep Argument descriptors in JavaScript `#` state and Language registries as authored typed maps. Typed authoring trusts those definitions while preserving optional argument ordering, required Rule/Schema-member collision checks, finite numeric normalization, optional record omission, and trailing optional trimming; `restore(description: unknown)` retains full shape, key, name, count, nested-value and metadata preflight before authored factories run.
- Root owns declaration-only emit policy. Keep package declarations and build metadata under its own `node_modules/.cache`; do not add package-local emit policy beyond `noEmitOnError`, output location, or buildinfo path.
