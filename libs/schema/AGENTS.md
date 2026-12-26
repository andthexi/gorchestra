# Schema package DOX

## Ownership

- `libs/schema` is the private ESM `@gorchestra/schema` workspace package: a reusable authoring, validation, and reconstruction building block with no concrete Type, Rule, or Codec catalog. Keep its documentation independent of higher-level packages and consumer catalogs.
- `src/index.ts` owns the public package surface; export consumer contracts, not implementation helpers or fixtures. Follow the [framework context](../../docs/schema/CONTEXT.md), [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md), and [project rules](../../docs/RULES.md).
- `src/redesign-guarantee` is a separately owned prototype, not part of the public facade. Do not modify, stage, or integrate it without explicit operator authorization.

## Implementation boundaries

- `validators.ts` owns Validator compilation, ValidationContext, Runnable contracts, and ValidationError results. Compiler callbacks return `ValidatorFn`; successful output values are authoritative. Failures use `{ valid: false, error: ValidationError }`, with path entries under `error.errors`; thrown exceptions remain distinct.
- `utils.ts` owns package-internal pipe assertion and error bridging. Framework-owned assertions throw ValidationError; composed callbacks bridge Schema errors into returned native pipe failures so parent paths survive. Preserve message ordering and string path segments without exposing helpers from the package facade.
- `arguments.ts` and `argumentValues.ts` separate runtime values, reconstruction payloads, and positional optionality. An optional flag permits omission, not automatic undefined acceptance. Built-in factory options preserve literal or boolean flags and child value/description types; container optionality does not follow child optionality. Descriptions remain lazy.
- Custom Argument restoration receives the full Language. This Argument-to-Language dependency is the operator-approved exception to the lower-level dependency rule; do not replace it with a callback or a framework-selected capability subset.
- `rules.ts` owns reusable Argument definitions and restoration pipes; Rule extends Validator and `Rule.use()` produces bound Uses. `types.ts` owns actual Rule-definition registries; Type extends Rule and `Type.use()` produces Schemas. Both carry one complete Authoring signature; Type derives its required Rule registry from that signature. Preserve generic signatures through Language; do not add an `author()` alias or rebuild arbitrary signatures from extracted parameters/results.
- `RuleInstance` and `TypeInstance` are narrow registry/runtime views, not replacement construction contracts. Concrete Rule Argument storage remains precisely typed and invariant; do not use `Rule<UseAuthoring>` or `Type<SchemaAuthoring>` as any-instance registry types. Type construction still requires concrete compatible Rules, and Language registration still requires concrete Types.
- `uses.ts` owns bound validators, ArgumentValues, identity, capability, metadata, UseDescription, and Runnable entry points. `UseAuthoring<Args, Result>` is the shared callable template; its default Result remains Use-only, while concrete Use/Schema factories specify complete result instances. Leave its Result parameter unconstrained so generic Schema capability and chain intersections remain expressible; Rule/Type authoring constraints still use the Use-only default. Execution dispatches through `this.compile()` and the `this.async` property; Schema inherits those entry points with complete-chain compilation and aggregate capability.
- `schemas.ts` owns SchemaDescription, ordered Uses, remaining factory availability, and chaining. Schema extends Use and must not depend on Type-owned recipe shapes. Direct and generated chaining share capability typing and remove selected names on new branches; reject unavailable, repeated, mismatched, or member-colliding names without running validators or describing arguments. Keep parent metadata separate from attached Use metadata.
- Keep one validation flow through ValidationContext.map: base failure skips Uses; a failed Use preserves the last successful output and does not skip later Uses. Merge errors by path and preserve failure even with no path entries. Capability comes only from declared validators and attached Uses, not Argument contents or unapplied factories. Known async work and undeclared thenables fail sync execution without retrying callbacks; indeterminate capability does not expose sync validation.
- `languages.ts` owns typed Type factories, reconstruction, and explicit codec routing. Require both `{ types, codecs }` maps. Restore typed SchemaDescription recipes through compositional Valleyed pipes, reject unknown or duplicate Use names, and invoke only supplied Argument restorers. Missing argument arrays become `[]`; restore only supplied tuple positions and preserve argument indexes. Do not pad omissions, invoke omitted restorers, or infer optionality from descriptor names. Reconstruction may compile validators but must not execute them or implicitly call codecs.
- Serialized Schema recipes use `uses`; Type's `rules` remains its definition registry. Bound descriptions contain names, supplied arguments, ordered Uses, and explicit metadata, not definition dumps or async flags. A complete Schema may itself be an attached Use and retain its nested chain.

## Local contracts

- Keep implementation and tests as package-owned relative source imports; external examples use the public package surface. Maintain JavaScript `#` state and immutable authoring branches and metadata copies.
- Test fixtures follow `<module>.fixtures.test.ts`. Keep fixture value imports dynamic and fixture types as inline import types inside guarded in-source test blocks; pure tests may use top-level imports. Exclude fixtures from suite discovery, not ordinary TypeScript checking.
- Keep Valleyed declared as `latest`; the workspace override owns its resolved version.
- Root owns declaration-only emit policy. Keep package declarations and build metadata under package-local `node_modules/.cache`; do not emit beside source or add an ESLint-only project.

## Verification

- Use `pnpm --filter @gorchestra/schema test` for the complete package suite. Root typecheck, lint, sequential workspace tests, formatting, and Fallow with an explicit base remain the full quality gates; report prototype or consumer failures without changing unrelated code or weakening checks.
- After documentation-only changes, check local links and run root `pnpm format`.
