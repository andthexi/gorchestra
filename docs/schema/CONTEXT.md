# Schema and Common Language

This context distinguishes the generic validation-only schema framework from Gorchestra's separately owned shared concrete Types and Rules. Package status and usage are documented in [`@gorchestra/schema`](../../libs/schema/README.md) and [`@gorchestra/schema-language`](../../libs/schema-language/README.md).

## Language

**Schema framework**: A reusable authoring and validation framework for defining schema languages, validating values without applying payload transformations, and comparing contracts with boolean guarantees. It provides no built-in Gorchestra Type or Rule catalog.

**Common language**: The separately owned set of shared Gorchestra Types and Rules composed using the Schema framework. Package-local or consumer-specific definitions remain possible.

**Argument**: A descriptor of one ordered definition parameter, including parameters that contain child Schemas.

**Rule**: A reusable constraint compiled with its declared arguments into a Schema used to check a value.

**Type**: A reusable value definition whose compiled Schema checks the complete value, including any child Schemas. Its registered Rules constrain authored uses without changing their value type.

**Schema**: An authored value contract combining a compiled Type with its arguments, applied Rules, and descriptive metadata. `required.guarantee(provided)` asks directionally whether the provided contract satisfies the required one.

**Validator**: A synchronous value check returning either success with the submitted value or failure with structured paths and messages, without transforming the payload.

## Relationships

- **Common language → Schema framework**: Shared Gorchestra Types and Rules are authored with the generic framework; they do not change its ownership or add a catalog to it.
- **Nodes → common language**: Node authors may compose the shared factories into input, output, error, and continuation value contracts. Protocol, acquisition, child-request and outcome-envelope validation remains separately owned by Nodes.
- **Language → Type → Schema**: A Language registers Types and exposes factories for authoring Schemas; registration supplies Type identity, while each Type's Rule map supplies its Rule identities.
- **Schema → Type → Rules**: Complete Type validation precedes applied Rules. A Type failure skips those Rules; otherwise every applied Rule contributes its returned failures in order. Exceptions remain distinct from returned validation failures.
- **Guarantees → validation**: Contract guarantees reason about accepted-value sets through exhaustive Type domains or explicit author comparison callbacks. They do not validate a particular runtime value, transform payloads, or prove arbitrary custom predicates automatically.

## Architectural decisions

- [Unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records the accepted compilation and result contract. Package READMEs document implemented usage and limits.
