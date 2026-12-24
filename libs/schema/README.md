# Async Schema Validation

`@gorchestra/schema` is the generic framework for author-authored schema languages. Define `Argument`, `Rule` and `Type` contracts, compile a `Language` into typed factories, validate values, and describe/restore schemas through the same language. Successful validator outputs are authoritative and may differ from submitted values. Validation may perform I/O while preserving immediate synchronous execution when a Schema's complete validation path is synchronous. Rule and Type definitions declare their own async capability; each Schema also carries capability from declared Schema arguments and applied Rules. This package supplies no concrete Gorchestra Type or Rule catalog.

## Validation calls

- Call `schema.validate(value)` for known synchronous schemas. It returns an immediate result, and TypeScript rejects this call when the Schema is known to be async.
- Call `await schema.validateAsync(value)` when a Schema may be async, or when an async API is preferred for either mode. Synchronous Schemas remain supported.
- A known async Schema rejects synchronous execution before invoking validators. An undeclared Promise or thenable is detected at runtime without retrying validation.
- Validation adds no implicit transformations: each successful validator's returned `value` is authoritative and may differ from its input. Returned failures are collected; thrown exceptions and rejections remain exceptions.

`Rule<Compiler>` and `Type<Authoring, Rules>` use protected constructors and static `from` factories. Their authored `compile` callbacks bind declared arguments and return `Validator<Value>` directly: `(value: unknown) => ValidationResult<Value>`. Type and Rule compiler callbacks are internal; `Language.from(types).compile()` exposes registered Type authoring callables, and Schemas expose declared generated Rule methods. Type attaches its declared Rules internally; the Rule map supplies chain-method names and argument types, not the Schema's value type. Validators return `{ valid: true, value }` or `{ valid: false, errors }`; a successful output is authoritative and may be a transformed value. Applied Rules receive the latest successful Type/Rule value in authored order; a failed Rule contributes errors without replacing that value, and later Rules still run.

Generic Types explicitly declare an authoring signature such as `<Value>(child: Schema<Value>) => SchemaWithRules<Schema<Value[]>, ListRules>`. Their callbacks return the corresponding `Validator<Value[]>`; direct Type compilation and Language factories return the combined Schema-and-Rule instance without losing child-dependent inference. This explicit authoring signature also applies to generic Types without Rules, because automatically replacing an arbitrary generic validator's return type can erase its child-dependent relationship. `Schema.from(type, validator)` creates a standalone named Schema, and `new Schema(type, validator)` is the protected subclass constructor; `describe()` preserves that supplied type name without requiring Language registration. The [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) explains this tradeoff.

Finite guarantee candidates need explicitly scoped semantics: candidates admitted as raw inputs are not interchangeable with potentially transformed successful outputs. Do not infer a guarantee for arbitrary authored transformations from this result-propagation contract.

## Validator authoring and composition

`Rule.from` and `Type.from` use direct-validator compile callbacks. Omit `async` (or set it to `false`) when the validator performs only synchronous work; use `async: true` when its own callback may return a Promise-like result. A declared async validator may return a result immediately or asynchronously. Compilation itself remains synchronous; I/O occurs during validation.

A composite whose own work is synchronous can use the framework-supplied execution context to run declared child Schemas in the selected mode. It needs one validator implementation, not paired sync/async Types, and it should not call `child.validate` directly. Use execution's child runner, result collector, and mapper to preserve order, compose nested paths, and keep all-sync validation immediate. Do not unconditionally `await` children or mark the composite async merely because it has child arguments.

## Capability propagation

A Schema is async when its Type validator is declared async, a declared Schema argument is async, or an applied Rule contributes async capability. The framework follows Argument descriptors through Schema values, lists, records, and present optional values. An available but unapplied async Rule does not promote a Schema. Copies such as metadata and applied Rule chains preserve the resulting capability; Language restoration recomputes it using its registered definitions.

Propagation is conservative: every declared Schema argument contributes even when an authored callback elects not to inspect it. Schemas hidden inside arbitrary closures cannot be discovered. TypeScript protects typed calls based on known capability, while runtime guards remain necessary for JavaScript callers and dishonest declarations.

## Common-language composites and ownership

The separate `@gorchestra/schema-language` catalog composes `list`, `box`, `tuple`, and `object` with the same execution context. Async children promote composite Schemas and preserve their nested error paths; when all children are sync, validation stays immediate. The generic framework does not own the concrete Gorchestra Type or Rule catalog.

Node dependency resolution and NodeContract integration are outside this generic Schema contract; they remain with the separately owned Nodes/Engine design.
