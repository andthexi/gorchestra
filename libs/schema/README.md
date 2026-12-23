# @gorchestra/schema

`@gorchestra/schema` is the generic framework for author-authored schema languages. Define `Argument`, `Rule` and `Type` contracts, compile a `Language` into typed factories, validate values, and describe/restore schemas through the same language. Successful validator outputs are authoritative and may differ from submitted values. This package supplies no concrete Gorchestra Type or Rule catalog.

The package root is the public API. Specialized Argument, Rule, Type, Schema and Language modules keep behavior and tests with each responsibility. See `src/language/index.test.ts` for a complete nested-language validation and restore example.

## Compilation API

`Rule<Compiler>` and `Type<Authoring, Rules>` use protected constructors and static `from` factories. Their authored `compile` callbacks bind declared arguments and return `Validator<Value>` directly: `(value: unknown) => ValidationResult<Value>`. The framework wraps that function in a Schema; public `Rule.compile` and `Type.compile` calls still return Schemas. Validators return `{ valid: true, value }` or `{ valid: false, errors }`; on success the returned `value` is authoritative and may be a transformed output of its declared type. The framework provides no built-in Gorchestra Type or Rule catalog. Generic Types explicitly declare an authoring signature such as `<Value>(child: Schema<Value>) => SchemaWithRules<Schema<Value[]>, ListRules>`; their callbacks return the corresponding `Validator<Value[]>`. Public Type/Language compilation returns the Schema with declared Rules attached, retaining child-dependent value inference without transforming type structure.

This work also means finite guarantee candidates need explicitly scoped semantics: candidates admitted as raw inputs are not interchangeable with potentially transformed successful outputs. Do not infer a guarantee for arbitrary authored transformations from this result-propagation contract.

Protected constructors permit subclasses, but inherited factories and Schema metadata/Rule copies do not promise to retain subclass-specific instance state. The default Schema factory constructs base Schema instances; authors needing subclass preservation must provide and verify their own compatible factory behavior.
