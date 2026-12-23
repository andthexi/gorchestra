# Unified validator compilation

Status: Accepted.

Separate Rule callbacks, composite Schema factories, and error collectors split the same validation contract across incompatible interfaces. Rule and Type definitions bind declared arguments through one `compile` callback returning `Validator<Value>` directly; the framework owns Schema construction and public compilation still returns Schemas, removing the author-side wrapper without adding a second result contract. Generic Types explicitly declare their public Schema authoring signature so the framework preserves child-dependent value types rather than reconstructing arbitrary generic returns through TypeScript conditional extraction. This trades a type-only authoring annotation for a smaller runtime interface while retaining complete child diagnostics: Type failure skips parent Rules, successful Type validation runs every applied Rule and collects returned errors, and authored exceptions propagate unchanged.
