# Schema Framework

Schema is a reusable framework for authored validation languages, executable value contracts, and reconstruction. This context owns terminology and relationships. The [package README](../../libs/schema/README.md) owns implemented APIs, behavior, examples, and limits.

## Language

**ExecutionContext**: The generic execution-mode and mapping foundation, independent of validation and proof semantics.

**Guarantee**: Trusted authored knowledge used to establish output compatibility. It binds proof arguments into comparison behavior or exhaustive finite knowledge; it does not infer knowledge from validator implementations.

**ArgumentValue**: A retained runtime argument and its lazy reconstruction description.

**Argument**: A descriptor that binds one definition parameter and restores its reconstruction payload. Runtime values, payloads, and positional optionality are distinct concerns.

**Validator**: A reusable value-validation compiler with declared capability and optional authored Guarantee knowledge. Successful outputs are authoritative and may differ from inputs.

**ValidationContext**: ExecutionContext specialised for validation results, path errors, and child validation.

**Use**: One executable bound validator, with identity, arguments, metadata, and optional bound proof knowledge. It owns Runnable execution and required-side comparison.

**Schema**: A Use that adds ordered composition, remaining factory availability, and aggregate capability. A complete Schema can itself be used as a bound unit.

**Rule**: A reusable constraint definition that declares parameters and authors named Uses.

**Type**: A Rule-derived value definition that authors Schemas and supplies their compatible Rule registry. Primitive and composite binding are distinct author-declared policies.

**Codec**: An authored synchronous encoder/decoder, independent of validation and reconstruction.

**Language**: A registry of named Types and codecs, exposing Type-authoring factories and reconstructing contracts from registered definitions.

## Relationships

- **Consumers → Schema framework**: Consumers author concrete definitions and select validation/serialization boundaries. The framework does not depend on consumer catalogs or application protocols.
- **Guarantee / ValidationContext → ExecutionContext**: Proofs and validation reuse the generic engine; neither introduces a second execution-mode implementation.
- **Validator → Guarantee**: A validation definition may retain separately authored proof knowledge. Validation capability and proof subject/mode are independent.
- **Argument → ArgumentValue**: Binding produces retained runtime values and descriptions; restoration reverses the authored payload representation.
- **Use → Validator / ArgumentValue / Guarantee**: Use binds executable validation and optional proof knowledge from supplied argument values.
- **Schema → Use**: Schema composes bound units while inheriting their execution interface. It owns composition behavior, not another Runnable implementation.
- **Rule → Validator / Argument / Use**: Rule adds declared parameter handling and named authoring to reusable validation.
- **Type → Rule / Schema**: Type adds compatible Rule registries and Schema-producing binding policies.
- **Language → Type / Schema / Codec**: Language supplies registered identities, reconstruction assembly, and explicit serializer selection. Each lower block retains ownership of its own behavior.
- **Argument → Language**: Full-Language custom restoration is the explicit dependency exception needed for nested Schema reconstruction and authored extensions.

## Guarantee knowledge

### Output compatibility

For provided and required contracts, compatibility means:

```text
outputs(provided) ⊆ acceptedValues(required)
```

Every possible successful provided output must be accepted by required, including authored transformations. This does not promise that provided always succeeds. Accepted-input inclusion alone is insufficient when outputs can change.

A true proof establishes compatibility; false means it has not been established. Names, matching arguments, TypeScript return types, and observed samples do not establish exhaustive knowledge. Authors own the meaning and completeness of their proofs.

### Definitions and finite knowledge

Finite knowledge covers all possible successful outputs for bound construction arguments, not a sample set or a caller-maintained summary. An explicitly empty domain means no successful outputs exist; unknown knowledge is not an empty domain. Reusing authored knowledge does not establish that it still covers outputs after additional filters or transformations.

### Execution and framework boundary

Guarantee itself does not inspect validators or perform Schema comparison. Its owner supplies complete required admission and must ensure knowledge covers the complete provided output contract. Proofs use the generic execution foundation rather than validation-specific results.

Use supplies bound comparison. Schema adds the responsibility to account for complete composition: it refuses inherited base knowledge after applied Uses rather than inferring transformed-domain proofs. Executable knowledge is not a reconstruction or transport format.

The [package README](../../libs/schema/README.md#standalone-guarantee-knowledge) owns proof APIs and finite traversal behavior; [Use and Schema usage](../../libs/schema/README.md#execution-and-composition) owns bound comparison and composition. Exact implementations live in [Guarantee](../../libs/schema/src/guarantees.ts), [Use](../../libs/schema/src/uses.ts), and [Schema](../../libs/schema/src/schemas.ts).

## Architectural decisions

- [Unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records framework-owned binding, complete generic authoring signatures, and authoritative result propagation.
