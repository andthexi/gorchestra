# @gorchestra/schema

`@gorchestra/schema` is the generic, validation-only framework for author-authored schema languages. Define `Argument`, `Rule` and `Type` contracts, compile a `Language` into typed factories, validate values without transforming them, and describe/restore schemas through the same language. This package supplies no concrete Gorchestra Type or Rule catalog.

The package root is the public API. Specialized Argument, Rule, Type, Schema and Language modules keep behavior and tests with each responsibility. See `src/language/index.test.ts` for a complete nested-language validation and restore example.

## Compilation API

`Rule<Compiler>` and `Type<Authoring, Rules>` use protected constructors and static `from` factories. Their authored `compile` callbacks bind declared arguments and return `Validator<Value>` directly: `(value: unknown) => ValidationResult<Value>`. The framework wraps that function in a Schema; public `Rule.compile` and `Type.compile` calls still return Schemas. Validators return `{ valid: true, value }` or `{ valid: false, errors }`. Type attaches its declared Rules internally; the Rule map supplies chain-method names and argument types, not the Schema's value type. `Language.from(types).compile()` exposes the registered Type authoring callables.

Generic Types explicitly declare an authoring signature such as `<Value>(child: Schema<Value>) => SchemaWithRules<Schema<Value[]>, ListRules>`. The authored callback returns `Validator<Value[]>`; direct Type compilation and Language factories return the combined Schema-and-Rule instance without losing child-dependent inference. This explicit authoring signature also applies to generic Types without Rules, because automatically replacing an arbitrary generic validator's return type can erase its child-dependent relationship. `Schema.from<Value>(validator)` remains available for standalone Schemas. The [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) explains this tradeoff.

Protected constructors permit subclasses, but inherited factories and Schema metadata/Rule copies do not promise to retain subclass-specific instance state. The default Schema factory constructs base Schema instances; authors needing subclass preservation must provide and verify their own compatible factory behavior.
