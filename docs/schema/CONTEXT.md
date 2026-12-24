# Schema and Common Language

This context distinguishes the generic authored schema framework, which propagates authoritative successful validator outputs, from Gorchestra's separate shared set of concrete schema Types, Rules, and codecs. Package status and usage are documented in [`@gorchestra/schema`](../../libs/schema/README.md) and [`@gorchestra/schema-language`](../../libs/schema-language/README.md).

## Language

**Schema framework**: A reusable authoring and validation framework for defining schema languages and validating values. Authored validators may return transformed values; the framework adds no implicit payload transformation or built-in Gorchestra Type or Rule catalog.

**Common language**: The separately owned set of shared Gorchestra Types, Rules, and codecs composed using the Schema framework. Package-local or consumer-specific definitions remain possible.

- **Codec**: An author-provided synchronous encoder/decoder registered under an explicit Language key. Codecs represent values at an owning storage or transport boundary; they do not validate or normalize Schema values.

**Argument**: A descriptor of one ordered definition parameter, including parameters that contain child Schemas.

**Rule**: A reusable constraint compiled with its declared arguments into a Schema used to check a value.

**Type**: A reusable value definition whose compiled Schema checks the complete value, including any child Schemas. Its registered Rules constrain authored uses without changing their value type.

**Schema**: An authored value contract combining a compiled Type with its arguments, applied Rules, and descriptive metadata.

**Validator**: A value check returning either success with its authoritative output value or failure with structured paths and messages. It may require asynchronous execution when declared or composed with asynchronous child Schemas; successful authored transformations are preserved.

## Relationships

- **Common language → Schema framework**: Shared Gorchestra Types and Rules are authored with the generic framework; they do not change its ownership or add a catalog to it.
- **Common language → Codec**: The shared catalog registers explicitly keyed serializers for consumers to select at owned value boundaries; the framework defines keyed routing but provides no serializer implementation.
- **Nodes → common language**: Node authors may compose the shared factories into input, output, error, and continuation value contracts. Protocol, acquisition, child-request and outcome-envelope validation remains separately owned by Nodes.
- **Language → Type → Schema**: A Language registers Types and exposes factories for authoring Schemas; registration supplies Type identity, while each Type's Rule map supplies its Rule identities.
- **Schema → Type → Rules**: Complete Type validation precedes applied Rules. A Type failure skips those Rules; otherwise every applied Rule receives the latest successful value in authored order, propagates its successful output, and contributes returned failures. Exceptions remain distinct from returned validation failures. Execution is synchronous unless the Type, declared child Schemas, or applied Rules require async validation; known async Schemas require the async runner before validators are invoked.

## Architectural decisions

- [Unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records the accepted compilation and result contract. Package READMEs document implemented usage and limits.
