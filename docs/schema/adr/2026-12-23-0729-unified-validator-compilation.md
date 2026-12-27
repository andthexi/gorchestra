# Unified validator compilation

Status: Accepted.

Separate Rule callbacks, author-side Schema factories, and error collectors split the same validation contract across incompatible interfaces. Rule and Type definitions supply one `compile` callback returning a `ValidatorFn`; the framework binds declared arguments into an executable Use or Schema rather than requiring author-side wrappers or a second result contract. Explicit complete authoring signatures preserve generic, child-dependent values through Rule, Type, and Language factories instead of attempting to reconstruct arbitrary generic returns with TypeScript conditional extraction; this trades a type-only authoring annotation for a smaller runtime interface.

Successful validator outputs are authoritative, so composition passes returned values rather than assuming the submitted candidate is unchanged. The [Schema composition contract](../../../libs/schema/README.md#execution-and-composition) owns ordering and returned-failure behavior; exceptions remain distinct from validation failures. This supersedes the earlier validation-only interpretation of the result contract.

[Use](../../../libs/schema/src/uses.ts) owns bound execution and [Schema](../../../libs/schema/src/schemas.ts) owns composition; the [package README](../../../libs/schema/README.md) documents their implemented authoring and validation APIs.
