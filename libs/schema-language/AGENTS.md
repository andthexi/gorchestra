# Schema language package DOX

## Ownership

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package owning the repo-facing concrete Types, Rules, codecs and validation consumer types. It builds on `@gorchestra/schema`; depend on its workspace public surface, not sibling source paths. Keep consumer-package implementations outside this package.
- Runtime exports are `language` and inferred `s = language.compile()`. Export `Schema<Value>` as the default async-safe native view accepting sync, async and indeterminate handles, and `SyncSchema<Value>` for explicitly known-sync handles; SyncSchema must assign to Schema. Export required value/result/error types explicitly, not the whole framework or its constructors. Concrete definitions and helper aliases remain package-internal unless another module needs them; follow [project rules](../../docs/RULES.md).
- Package usage and contracts live in [README.md](README.md). Keep documentation focused on the current concrete catalog, with the generic framework remaining separately owned.

## Authoring and execution

- Rule/Type definitions declare Argument arrays, async capability, and compiler callbacks returning ValidatorFn. Preserve complete generic authoring signatures, SchemaValue inference, and one-use SchemaChain availability. Use the current Use-based API, not compatibility aliases or positional Schema constructors.
- Primitive definitions declare synchronous execution. List, Object and Tuple use the framework's Type.composite helper with explicit child-capability callbacks. Preserve one Authoring signature and precise sync, async and indeterminate cases through metadata copies and reconstruction; do not restore implicit Argument-capability discovery or mark every composite async. Consumer aliases do not replace instances or alter native inference/dispatch; use Schema for boundaries that always call the async entry points.
- Composite validators use ValidationContext.run/map and collect child results in order. Results use `{ valid: false, error: ValidationError }`; path entries are ValidationPathErrors under `error.errors`. Preserve complete nested errors and last successful child outputs, and never infer success merely because a failed child's error list is empty. Runtime child guards and thenable rejection remain active for stale or forged inputs.
- `min` is one Use per branch and keeps a polymorphic Authoring signature so attaching it preserves the concrete string/list/tuple Value type. The optional message permits omission; its Argument contract owns supplied-value acceptance. Descriptions and reconstruction retain the supplied positional arguments without padding omitted values.
- Use the framework's narrow RuleInstance view for runtime registry reflection. Keep precise Type/Rule instances and complete factory signatures at authoring boundaries; do not erase concrete Arguments or factories to broad Authoring instance types.
- Language registration requires explicit `types` and `codecs` maps. Authored Schema recipes use `uses`, while Type definitions retain `rules`. Reconstruction accepts typed SchemaDescription payloads, compiles without executing value validators, and does not implicitly invoke codecs. Transport decoding returns unknown; preserve validation at external payload boundaries.

## Local contracts

- Successful non-primitive validation returns a new container, even for unchanged values and empty containers. Object and List/Tuple compose successful child outputs without mutating submitted values; this is not a deep-clone requirement for unrelated extra property values.
- Preserve Object extra own properties, descriptors, prototypes, symbols, and own **proto** fields. Read declared accessors once per validation snapshot. Validate every List/Tuple index, treating holes as undefined; successful positions become own elements. Preserve array descriptors, prototypes, length, and frozen/sealed behavior.
- Use relative source imports within the package. Fixtures follow `<module>.fixtures.test.ts`; pure tests may import them directly, while implementation files keep fixture value imports dynamic inside guarded in-source test blocks and fixture type references as inline import types. Exclude fixtures from suite discovery, not ordinary TypeScript checking.
- Consume framework-owned Argument validation and reconstruction contracts through `@gorchestra/schema`; keep dependency details out of catalog integration tests.
- Root owns compiler/project references and declaration-only policy. Keep declarations and build metadata under this package's node_modules/.cache; do not emit beside source or introduce an ESLint-only project.

## Test ownership

- `src/index.integration.test.ts` keeps a small integration suite for the runtime/type facade, native consumer-type assignability, concrete factory registration, nested catalog composition, registered codecs and composite Type metadata/capability reconstruction. Do not duplicate generic authoring, chaining, assertion, or restoration tests owned by Schema.
- Type validation, copied outputs, descriptors, sparse positions, and capability policy belong to `types/` tests. Composite Type tests check declared sync/async/indeterminate capability only; generic Promise execution, assertions, and child-runner guards belong to Schema, not a separate async-validator suite. Codec value/encoding semantics belong to `codecs/` tests. Move unique regressions to their owning module before removing broad language tests.

## Verification

- Run the complete `pnpm --filter @gorchestra/schema-language test` suite. Root lint, typecheck, sequential workspace tests, formatting, and Fallow with an explicit base remain the full quality gates.
- After documentation changes, check local links and root formatting. Report failures outside this package rather than changing unrelated code or weakening checks.
