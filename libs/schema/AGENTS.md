# Schema package DOX

## Ownership and status

- `libs/schema` is the private ESM `@gorchestra/schema` workspace package. It provides an author-authored schema language framework whose validators return declared successful output values and structured validation errors; successful outputs may differ from submitted values. Concrete Gorchestra Types or Rules belong in the separate common-language package.
- Keep the public package root as the import surface. Do not add concrete Gorchestra Types or Rules to the generic framework.
- Root `async` declares a definition's own work; aggregate capability also includes declared Schema arguments and applied Rules. Keep compilation synchronous and preserve exact value/capability inference through public factories, Rule chaining, metadata, and restoration.
- Generated Rule methods infer supplied Schema argument capability recursively through lists, records, and present optional values. Preserve exact sync/async cases and refuse synchronous validation for indeterminate capability; keep compiler callbacks private.
- Known async Schemas reject `.validate` before invoking validators; `.validateAsync` always returns a Promise. Composite validators use one Schema-supplied execution context for child execution and ordered error collection. Undeclared thenables fail without retry; this cannot prevent effects from dishonest callbacks that already ran.
- Follow the accepted [unified validator compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md). Authored definition callbacks return validators; the framework wraps them in Schemas for public compilation. Explicit generic authoring signatures preserve the existing Schema value through generated Rule methods. Apply minimal exports to all specialist modules without a second framework facade.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep Valleyed declared as `latest`; the workspace override owns its resolved version.
- Keep Argument descriptors in JavaScript `#` state and Language registries as authored typed maps. Typed authoring trusts those definitions while preserving optional argument ordering, required Rule/Schema-member collision checks, finite numeric normalization, optional record omission, and trailing optional trimming; `restore(description: unknown)` retains full shape, key, name, count, nested-value and metadata preflight before authored factories run.
- Root owns declaration-only emit policy. Keep package declarations and build metadata under its own `node_modules/.cache`; do not add package-local emit policy beyond `noEmitOnError`, output location, or buildinfo path.
