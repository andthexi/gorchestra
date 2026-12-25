# Schema package DOX

## Ownership and status

- `libs/schema` is the private ESM `@gorchestra/schema` workspace package. It provides a generic framework for author-authored schema languages, with no concrete Type, Rule, or Codec implementations. Successful validator outputs are authoritative and may differ from submitted values.
- Keep the public package root as the import surface. Follow the accepted [unified validator compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md): authored definition callbacks return validators; the framework wraps them in Schemas for public compilation. `CompiledSchema<Instance>` infers chainable Rule methods from the Schema's Rules parameter. Use explicit generic authoring signatures where necessary to preserve child-dependent Schema values.
- Root `async` declares a Type or Rule definition's own work; aggregate Schema capability also includes declared Schema arguments and applied Rules. Keep compilation synchronous and preserve exact value/capability inference through public factories, Rule chaining, metadata, and restoration.
- `.validate(value)` is immediate and statically unavailable for known async Schemas; `.validateAsync(value)` always returns a Promise. Known async Schemas refuse sync execution before validators run; undeclared thenables fail without retrying callbacks.
- Generated Rule methods infer supplied Schema argument capability recursively through lists, records, and present optional values. Preserve exact sync/async cases and refuse synchronous validation for indeterminate capability; compiler callbacks remain private.
- Keep Argument descriptors in JavaScript `#` state and Language registries as authored typed maps. Typed authoring trusts those definitions while preserving optional argument ordering, required Rule/Schema-member collision checks, and finite numeric normalization; `restore(description: unknown)` retains full shape, key, name, count, nested-value and metadata preflight before authored factories run.
- `Language.from` requires explicit `{ types, codecs }` maps. Encoding is explicit; schema description and restoration preserve their described payloads without implicit codec calls. Box/Object/List/Tuple return copied containers that preserve successful child outputs and existing descriptor/prototype/hole behavior.

## Isolated redesign

- `src/redesign` remains separate from the legacy implementation and package facade; do not integrate it without explicit authorization.
- `Argument<Value, Description>` and `ArgumentValue<Value, Description>` distinguish runtime values from reconstruction payloads. Composite Arguments propagate both types; restoration validates described values through Valleyed pipes.
- Custom Argument restoration receives the Language itself. This Argument-to-Language dependency is an operator-approved exception to the lower-level dependency-direction rule because custom Arguments may need Language properties the framework cannot anticipate. Do not replace it with a callback or a framework-selected capability subset.
- Rule and Type pipes restore recipes; Language transforms them into Schemas without executing validators or implicitly invoking codecs. Applied Rule metadata belongs to the bound Rule Schema, not the parent.
- Omitted `arguments` properties remain a deferred restoration TODO. Keep its regression visible rather than suppressing it or changing production defaulting without authorization.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep Valleyed declared as `latest`; the workspace override owns its resolved version.
- Keep Argument descriptors in JavaScript `#` state and Language registries as authored typed maps. Typed authoring trusts those definitions while preserving optional argument ordering, required Rule/Schema-member collision checks, and finite numeric normalization; `restore(description: unknown)` retains full shape, key, name, count, nested-value and metadata preflight before authored factories run.
- Root owns declaration-only emit policy. Keep package declarations and build metadata under its own `node_modules/.cache`; do not add package-local emit policy beyond `noEmitOnError`, output location, or buildinfo path.
