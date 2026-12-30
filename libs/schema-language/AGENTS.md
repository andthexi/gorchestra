# Schema language package DOX

## Ownership

- `libs/schema-language` owns the concrete Gorchestra Types, Rules, codecs, and their registration in `src/index.ts`. Core, Nodes, Engine, and separate prototypes remain outside this package's work scope.
- [README.md](README.md) owns catalog usage and value contracts. [Schema documentation](../schema/README.md) owns the reusable framework API; consume it through `@gorchestra/schema` rather than sibling source paths.
- Follow the canonical [project rules](../../docs/RULES.md) for module, documentation, and test ownership.

## Local contracts

- Preserve the runtime-only `language`/`s` facade and explicit native `Schema`, `SyncSchema`, value/result/error consumer types; do not restore wildcard framework forwarding.

- Keep Types in `src/types/<type>.ts`, or `src/types/<type>/index.ts` when they own type-specific Rules. Shared Arguments live in `types/__arguments.ts`; shared Rules live in `types/__rules/`, and a Type's rule-map key is its public chain-method name.
- Default, Discriminate, List, Nullable, Nullish, Object, Optional, Or, Record, and Tuple use `Type.composite` with capability callbacks accounting for their child Schemas. Keep catalog-specific validation and output construction in their owning Type modules. Discriminate selects an own Schema entry by an own string discriminant and delegates the whole input without reconstructing child outputs or prefixing their diagnostics.
- Or validates alternatives sequentially against the original input and stops child execution at the first success. Failed alternatives use `['$or', branchIndex, ...childPath]` diagnostic prefixes; do not extend the Schema error model.
- Node and PinnedNode are synchronous shape-only Types in `types/node.ts`, with no resolver or acquisition dependencies. Node selects the pinned shape by an own `version` key and never falls back after rejection; PinnedNode accepts only the pin shape. Keep their existing discriminator checks in that module. Reference DTOs forbid mixed fields in TypeScript; runtime validation retains Object projection.
- Undefined is a synchronous, rule-free value validator using the shared optional error-message Argument; do not treat it as a property-presence check.
- Unknown is a synchronous identity validator whose optional Value generic is unchecked and defaults to unknown; do not inspect or copy its inputs or infer runtime acceptance of Value from its annotation. Record owns `rules/non-empty.ts` and its `nonEmpty` chain key; apply it to validated Record entries, not Object or input properties discarded by Record validation.
- Register Type and codec additions in `src/index.ts` and update the catalog usage in README.md.
- Every Type and Rule definition declares a Guarantee; use `Guarantee.none()` while the catalog has no proof knowledge. Authoring annotations declare each Type's Value and capability directly; compiler-only aliases remain internal rather than leaking into exported factory signatures.

## Tests

- Definition tests stay in guarded `import.meta.vitest` blocks in their owning Type, Rule, or codec module. Composite value tests use real catalog Types as children; array reading and child-collection variations belong to their `utils/` modules.

## Verification

- Run the complete `pnpm --filter @gorchestra/schema-language test` suite.
- After documentation changes, check local links and run `pnpm format`.
