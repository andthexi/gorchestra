# Types package contract

- `@gorchestra/types` is a private ESM workspace package whose public facade exports types only; keep implementation modules `deep-readonly` and `result` separate and add no runtime utilities or dependencies.
- `DeepReadonly<T>` is a compile-time recursive readonly view. Preserve function signatures and attached properties unchanged, tuple structure and modifiers, and literal/union types. Map and Set become readonly collection interfaces with recursively readonly entries; Date retains its exact input subtype/intersection shape and remains mutable through Date methods. Do not imply copy, freeze, validation, alias isolation, method purity or universal builtin immutability.
- `Result<Value, Error>` remains the exact two-branch discriminated union and is separate from readonly behavior.
- Keep package runtime behavior tests adjacent to each module. Ordinary TypeScript project checking verifies authored type contracts; do not add compilation-only or negative type-test harnesses.
- Verify with `pnpm --filter @gorchestra/types test` and `pnpm exec tsc -b libs/types --pretty false`. Root tooling owns lint and formatting.
