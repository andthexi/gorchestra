# Schema language package DOX

## Ownership

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package for concrete Gorchestra Types, Rules, and codecs. It builds on `@gorchestra/schema`; depend on its workspace public surface, not sibling source paths. Keep Core, Nodes, Engine, and separate prototypes outside ordinary package work.
- Export only `language` and inferred `s = language.compile()` from the package facade. Concrete definitions and helper aliases remain package-internal unless another module needs them; follow [project rules](../../docs/RULES.md).
- Package usage and contracts live in [README.md](README.md). Keep documentation focused on the current concrete catalog, with the generic framework remaining separately owned.

## Authoring and execution

- Rule/Type definitions declare Argument arrays, async capability, and compiler callbacks returning ValidatorFn. Preserve complete generic authoring signatures, SchemaValue inference, and one-use SchemaChain availability. Use the current Use-based API, not compatibility aliases or positional Schema constructors.
- Boolean and Null are rule-free primitive Types in `types/boolean.ts` and `types/null.ts`. Their factories accept the shared optional error-message Argument. Boolean accepts only primitive booleans; Null accepts only null, not undefined. Both preserve accepted values without coercion.
- Is and In are synchronous, rule-free Types in `types/is.ts` and `types/in.ts`. Const-generic signatures preserve singleton/member-union Values; equality uses `===` without coercion and successful validation preserves the submitted value, including negative zero. Shared literal Arguments reject non-finite bound constants. In uses ordinary `Argument.list` over the shared literal Argument; framework composite binding validates children and snapshots their outputs, so caller mutation cannot change the authored domain or recipe. Do not introduce a catalog-specific membership Argument wrapper. Empty lists are legal always-invalid `never` contracts.
- Primitive definitions declare synchronous execution. List, Object, and Tuple use framework-owned Type.composite and explicitly declare bound Validator capability from child contracts. Preserve complete Authoring signatures and precise sync, async, and indeterminate cases through metadata copies and reconstruction; do not restore implicit Argument-capability discovery or mark every composite async.
- Composite validators use ValidationContext.run/map and collect child results in order. Results use `{ valid: false, error: ValidationError }`; path entries are ValidationPathErrors under `error.errors`. Preserve complete nested errors and last successful child outputs, and never infer success merely because a failed child's error list is empty. Runtime child guards and thenable rejection remain active for stale or forged inputs.
- `min` is one Use per branch and keeps a polymorphic Authoring signature so attaching it preserves the concrete string/list/tuple Value type. The optional message permits omission; its Argument contract owns supplied-value acceptance. Descriptions and reconstruction retain the supplied positional arguments without padding omitted values.
- Use the framework's narrow RuleInstance view for runtime registry reflection. Keep precise Type/Rule instances and complete factory signatures at authoring boundaries; do not erase concrete Arguments or factories to broad Authoring instance types.
- Language registration requires explicit `types` and `codecs` maps. Authored Schema recipes use `uses`, while Type definitions retain `rules`. Reconstruction accepts typed SchemaDescription payloads, compiles without executing value validators, and does not implicitly invoke codecs. Transport decoding returns unknown; preserve validation at external payload boundaries.

## Local contracts

- Object, List, and Tuple return fresh ordinary containers containing only validated fields/items, including unchanged and empty values. Drop extra properties and symbols; do not copy source prototypes, property attributes, or frozen/sealed/non-extensible state. Preserve authoritative child outputs without mutating inputs; this is not a deep-clone requirement. No preservation option is currently exposed.
- Object materializes declared fields as ordinary enumerable data properties, including a safe own `__proto__` field. Read declared own accessors once per input snapshot. Validate every List/Tuple index, treating holes as undefined; successful outputs are dense arrays. Tuple requires exact length.
- Keep Types in `src/types/<type>.ts`, or `src/types/<type>/index.ts` when they own specific Rules under `rules/<rule>.ts`. Reuse shared Arguments from `types/__arguments.ts` and shared Rules from `types/__rules/`. Definition tests remain in their owning source modules under guarded `import.meta.vitest` blocks.
- Use relative source imports within the package. Fixtures follow `<module>.fixtures.test.ts`; pure tests may import them directly, while implementation files keep fixture value imports dynamic inside guarded in-source test blocks and fixture type references as inline import types. Exclude fixtures from suite discovery, not ordinary TypeScript checking.
- Consume framework-owned Argument validation and reconstruction contracts through `@gorchestra/schema`; keep dependency details out of catalog wiring tests.
- Root owns compiler/project references and declaration-only policy. Keep declarations and build metadata under this package's node_modules/.cache; do not emit beside source or introduce an ESLint-only project.

## Test ownership

- `src/index.ts` owns one guarded in-source wiring test for the intended Type registrations, exported factory keys, and registered codecs. Do not add a separate catalog integration suite or repeat validation, cloning, diagnostics, codec semantics, metadata, capability, or reconstruction behavior already owned by Schema or the concrete definition modules.
- Type validation, plain projected outputs, extra-property stripping, input snapshots, sparse positions, and capability policy belong to `types/` tests. Composite Type tests check declared sync/async/indeterminate capability only; generic Promise execution, assertions, and child-runner guards belong to Schema, not a separate async-validator suite. Codec value/encoding semantics belong to `codecs/` tests. Move unique regressions to their owning module before removing broad language tests.

## Verification

- Run the complete `pnpm --filter @gorchestra/schema-language test` suite. Root lint, typecheck, sequential workspace tests, formatting, and Fallow with an explicit base remain the full quality gates.
- After documentation changes, check local links and root formatting. Report failures outside this package rather than changing unrelated code or weakening checks.
