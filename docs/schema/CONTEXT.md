# Schema and Common Language

This context distinguishes the generic validation-only schema framework from Gorchestra's separate shared set of concrete schema Types and Rules. Package status and usage are documented in [`@gorchestra/schema`](../../libs/schema/README.md) and [`@gorchestra/schema-language`](../../libs/schema-language/README.md).

## Language

**Schema framework**: A reusable authoring and validation framework for defining schema languages and validating values without applying payload transformations. It provides no built-in Gorchestra Type or Rule catalog.

**Common language**: The separately owned set of shared Gorchestra Types and Rules composed using the Schema framework. Package-local or consumer-specific definitions remain possible.

## Relationships

- **Common language → Schema framework**: Shared Gorchestra Types and Rules are authored with the generic framework; they do not change its ownership or add a catalog to it.
- **Nodes → common language**: Node authors may compose the shared factories into input, output, error, and continuation value contracts. Protocol, acquisition, child-request and outcome-envelope validation remains separately owned by Nodes.
