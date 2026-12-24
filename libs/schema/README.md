# @gorchestra/schema

`libs/schema` is the generic authored validation framework. It composes Types and Rules, enforces their declared contracts, and exposes Language for reusable schema languages. The framework provides no concrete Type, Rule, or Codec implementations. See `src/language/integration.test.ts` for a complete nested-language validation and restore example.

## Compilation API

`Rule<Compiler>` and `Type<Authoring, Rules>` use protected constructors and static `from` factories. Their authored `compile` callbacks bind declared arguments and return `Validator<Value>` directly: `(value: unknown) => ValidationResult<Value>`. Type and Rule compiler callbacks remain encapsulated; the framework wraps authored validators in Schemas, public Rule/Type compilation returns Schemas, and `Language.from({ types, codecs }).compile()` exposes registered Type authoring callables while requiring the complete codec map even when empty. Type attaches its declared Rules internally, and `CompiledSchema<Schema<Value, Rules>>` infers the corresponding chain-method names and argument types from that Schema parameter. Validators return `{ valid: true, value }` or `{ valid: false, errors }`; successful outputs are authoritative. Applied Rules receive the latest successful value in authored order; a failed Rule contributes errors without replacing that value, and later Rules still run.

Generic Types explicitly declare their authoring signature at the implementation that needs it. Their callbacks return corresponding Validators; direct Type compilation and Language factories preserve child-dependent inference. `Schema.from(type, validator)` creates a standalone named Schema, and `new Schema(type, validator)` is the protected subclass constructor; `describe()` preserves that supplied type name without requiring Language registration. The [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) explains the tradeoff.

Finite guarantee candidates need explicitly scoped semantics: candidates admitted as raw inputs are not interchangeable with potentially transformed successful outputs. Do not infer a guarantee for arbitrary authored transformations from this result-propagation contract.

Protected constructors permit subclasses, but inherited factories and Schema metadata/Rule copies do not promise to retain subclass-specific instance state. The default Schema factory constructs base Schema instances; authors needing subclass preservation must provide and verify their own compatible factory behavior.
