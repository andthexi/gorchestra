# Schema package DOX

## Ownership

- `libs/schema` owns the reusable Schema framework, not concrete consumer Types, Rules, or codecs. `src/index.ts` owns its public surface.
- [README.md](README.md) owns implemented API usage; [framework context](../../docs/schema/CONTEXT.md) owns language and relationships. Follow the [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) and canonical [project rules](../../docs/RULES.md).

## Building-block ownership

Use these boundaries for documentation and tests, including within this package:

| Owner               | Functionality introduced                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `execution.ts`      | Generic execution mode, mapping, async admission, and thenable guards.                                                            |
| `guarantees.ts`     | Authored proof compilation and finite-domain traversal.                                                                           |
| `argumentValues.ts` | Retained runtime values and lazy describer invocation.                                                                            |
| `arguments.ts`      | Parameter descriptors, binding callbacks, and value restoration/composition.                                                      |
| `validators.ts`     | Validator compilation and knowledge definitions; ValidationContext result/error construction and child execution.                 |
| `utils.ts`          | Internal pipe assertion and Schema/native error bridging.                                                                         |
| `uses.ts`           | Bound validator/proof construction, Runnable methods, metadata, recipes, and required-side comparison.                            |
| `schemas.ts`        | Ordered Use composition, remaining factories, aggregate capability, composed recipes, and removal of unsafe base proof knowledge. |
| `rules.ts`          | Declared parameter ordering/binding, definition metadata, named Use factories, and argument restoration pipes.                    |
| `types.ts`          | Rule registries, primitive/composite binding policies, Schema factories, and registered-Use recipe validation.                    |
| `codecs.ts`         | Retention of authored encoder/decoder callbacks, not serialization algorithms.                                                    |
| `languages.ts`      | Named registries/factories, reconstruction assembly, and explicit codec routing.                                                  |

## Local contracts

- Validator construction and Rule/Type definitions require authored Guarantee knowledge; explicit `Guarantee.none()` represents unavailable knowledge. Use always binds a proof, and composed-provider Schemas retain the existing conservative refusal through None rather than optional proof state. Do not supply None as an implicit constructor default.
- Custom Argument restoration receives the full Language. This is the approved dependency exception; do not replace it with a restricted callback or capability subset.
- Preserve complete generic authoring signatures across Rule, Type, and Language. Runtime registry views are not replacement construction contracts.
- Rule's parameter mapping stays homomorphic over an inferred argument tuple; mapping directly over `keyof Parameters<Authoring>` also maps array members and loses tuple shape. Keep public signatures structural or based on exported contracts, with storage-only aliases remaining private.
- `src/index.test.ts` checks facade wiring only. Cross-block tests belong in an integration suite only when they prove behavior introduced by that interaction; do not replay each block's cases.

## Verification

- Run the complete `pnpm --filter @gorchestra/schema test` suite.
- After documentation changes, check local links and run `pnpm format`.
