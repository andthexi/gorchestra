# Schema package DOX

## Ownership and status

- `libs/schema` is the private ESM `@gorchestra/schema` workspace package. It provides a generic framework for author-authored schema languages, with no concrete Type, Rule, or Codec implementations. Successful validator outputs are authoritative and may differ from submitted values.
- Keep the public package root as the import surface.
- Follow the accepted [unified validator compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md). Authored definition callbacks return validators; the framework wraps them in Schemas for public compilation. `CompiledSchema<Schema<Value, Rules>>` infers chainable Rule methods from the Schema's Rules parameter. Apply explicit generic authoring signatures where necessary to preserve child-dependent Schema values.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep Valleyed declared as `latest`; the workspace override owns its resolved version.
- Keep Argument descriptors in JavaScript `#` state and Language registries as authored typed maps. Typed authoring trusts those definitions while preserving optional argument ordering, required Rule/Schema-member collision checks, and finite numeric normalization; `restore(description: unknown)` retains full shape, key, name, count, nested-value and metadata preflight before authored factories run.
- Root owns declaration-only emit policy. Keep package declarations and build metadata under its own `node_modules/.cache`; do not add package-local emit policy beyond `noEmitOnError`, output location, or buildinfo path.
