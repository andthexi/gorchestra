# Schema Framework

Schema is a reusable building block for authoring validation languages, executing value contracts, and reconstructing authored Schemas. Successful validator outputs are authoritative. Package usage and limits are documented in [`@gorchestra/schema`](../../libs/schema/README.md).

## Language

**Schema framework**: A reusable authoring and validation framework for defining schema languages and validating values. Authored validators may transform values; the framework adds no implicit payload transformation or built-in Gorchestra Type or Rule catalog.

**Language**: A registry of named Types and explicitly keyed codecs. It exposes typed Schema-authoring factories and reconstructs authored Schemas from recipes using its registered definitions.

**Codec**: An author-provided synchronous encoder/decoder selected at an owning storage or transport boundary. Codec routing is explicit and separate from Schema validation, description, and reconstruction.

**Argument**: A descriptor of one ordered definition parameter, with independent runtime-value and reconstruction-payload types. Its optionality permits positional omission; it does not imply that an explicitly supplied undefined value is accepted. Parameters may contain child Schemas or composed containers.

**ExecutionContext**: The generic synchronous/asynchronous execution mode and mapping engine. It admits declared work before invoking it and rejects unsupported asynchronous execution without starting that work.

**ValidationContext**: An ExecutionContext specialised for validation results, errors and child validation. Validation behavior reuses the common execution engine rather than maintaining a second mode implementation.

**Validator**: A reusable compiler with declared execution capability. Binding its arguments produces a value-check function whose successful output is authoritative and whose returned failures carry structured paths and messages.

**Rule**: A reusable constraint definition with declared Arguments. Authoring binds it into a named Use rather than a Schema.

**Type**: A reusable value definition with declared Arguments and a registry of compatible Rule definitions. Authoring creates a Schema with the Type's bound validator as its base and the registered Rules available for composition. Primitive binding uses the definition's declared capability; composite binding uses an explicit author-provided policy to declare each bound validator's capability.

**Use**: One executable bound validator with its arguments, identity, declared capability, and authored metadata. It owns validation and assertion behavior and describes itself as a reconstruction recipe.

**Schema**: A Use that also composes ordered Uses into a complete value contract. It owns remaining composition availability and aggregate execution capability; a complete Schema may itself be used as a bound unit in another Schema.

## Relationships

- **Consumers → Schema framework**: Consumers author their own Types, Rules, and codecs and select the value boundaries at which validation or serialization runs. The framework owns generic authoring, execution, and reconstruction; it does not depend on consumer catalogs or application protocols.
- **Language → Codec**: A Language routes explicit codec selections to authored serializers. Encoding and decoding are separate from value validation and Schema reconstruction.
- **Language → Type → Schema**: Language registration supplies Type identity and exposes its complete authoring signature. Each Type's Rule registry supplies the identities and factories available on an authored Schema. Composite binding policies remain attached to Type definitions through metadata copies and reconstruction; the framework does not infer capability from Argument contents.
- **Rule → Use**: Authoring binds declared Arguments and a validator without executing value validation. Definition metadata and authored Use metadata are separate; attaching a Use does not overwrite the parent Schema's metadata.
- **Schema → Use**: The base validator runs first. Base failure skips attached Uses; otherwise every attached Use receives the latest successful value in authored order. A failed Use contributes errors without replacing that value or skipping later Uses. Returned errors are merged by path; thrown exceptions remain distinct from returned failures.
- **ValidationContext → ExecutionContext**: Validation retains result construction, path-error merging and child validation while inheriting generic mode, mapping and guarded execution. The execution foundation does not depend on validation-specific contracts.
- **Schema → execution**: Capability comes from the base validator's declaration and attached Uses, not from Argument contents or available but unapplied factories. Only known synchronous contracts admit synchronous execution. Runtime guards reject declared async work and undeclared thenables without retrying validators; child execution follows the selected validation context.
- **Argument → Language**: Custom Argument restoration receives the full Language so it can reconstruct child Schemas and use other language capabilities needed by extensions. Reconstruction restores supplied arguments, ordered Uses, and authored metadata without executing value validators or implicitly invoking codecs.

## Architectural decisions

- [Unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records framework-owned binding, complete generic authoring signatures, and authoritative result propagation. Package READMEs document implemented usage and limits.
