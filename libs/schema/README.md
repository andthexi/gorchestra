# @gorchestra/schema

`@gorchestra/schema` is the generic, validation-only framework for author-authored schema languages. Define `Argument`, `Rule` and `Type` contracts, compile a `Language` into typed factories, validate values without transforming them, and describe/restore schemas through the same language. This package supplies no concrete Gorchestra Type or Rule catalog.

The package root is the public API. Specialized Argument, Rule, Type, Schema and Language modules keep behavior and tests with each responsibility. See `src/language/index.test.ts` for a complete nested-language validation and restore example.

## Compilation API

`Rule<Compiler>` and `Type<Authoring, Rules>` use protected constructors and static `from` factories. Their authored `compile` callbacks bind declared arguments and return `Validator<Value>` directly: `(value: unknown) => ValidationResult<Value>`. Type and Rule compiler callbacks are internal; `Language.from(types).compile()` exposes registered Type authoring callables, and Schemas expose declared generated Rule methods. Type attaches its declared Rules internally; the Rule map supplies chain-method names and argument types, not the Schema's value type. Validators return `{ valid: true, value }` or `{ valid: false, errors }`.

Generic Types explicitly declare an authoring signature such as `<Value>(child: Schema<Value>) => SchemaWithRules<Schema<Value[]>, ListRules>`. The authored callback returns `Validator<Value[]>`; direct Type compilation and Language factories return the combined Schema-and-Rule instance without losing child-dependent inference. This explicit authoring signature also applies to generic Types without Rules, because automatically replacing an arbitrary generic validator's return type can erase its child-dependent relationship. `Schema.from(type, validator)` creates a standalone named Schema, and `new Schema(type, validator)` is the protected subclass constructor; `describe()` preserves that supplied type name without requiring Language registration. The [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) explains this tradeoff.

Protected constructors permit subclasses, but inherited factories and Schema metadata/Rule copies do not promise to retain subclass-specific instance state. The default Schema factory constructs base Schema instances; authors needing subclass preservation must provide and verify their own compatible factory behavior.
