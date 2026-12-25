# Unified validator compilation

Status: Accepted.

Separate Rule callbacks, author-side Schema factories, and error collectors split the same validation contract across incompatible interfaces. Rule and Type definitions supply one `compile` callback returning a `ValidatorFn`; the framework binds declared arguments into an executable Use or Schema rather than requiring author-side wrappers or a second result contract. Explicit complete authoring signatures preserve generic, child-dependent values through Rule, Type, and Language factories instead of attempting to reconstruct arbitrary generic returns with TypeScript conditional extraction; this trades a type-only authoring annotation for a smaller runtime interface.

Successful validator outputs are authoritative and may differ from the submitted candidate; the framework introduces no automatic coercion or other implicit transformation. A Schema's base validation precedes attached Uses: base failure skips them, while success runs every Use in authored order with the latest successful value. A failed Use contributes errors without replacing that value or skipping later Uses; returned errors merge by path, and validation exceptions propagate unchanged. This supersedes any earlier validation-only interpretation of the result contract.

[Use](../../../libs/schema/src/uses.ts) owns bound execution and [Schema](../../../libs/schema/src/schemas.ts) owns composition; the [package README](../../../libs/schema/README.md) documents their implemented authoring and validation APIs.
