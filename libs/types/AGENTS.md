# Types package contract

- `@gorchestra/types` is a private ESM workspace package whose public facade exports types only; keep the `DeepReadonly` and `Result` implementations in flat `src/deep-readonly.ts` and `src/result.ts` files and add no runtime utilities or dependencies.
- `DeepReadonly<T>` is a compile-time recursive readonly view. Preserve function signatures and attached properties unchanged, tuple structure and modifiers, and literal/union types. Map and Set become readonly collection interfaces with recursively readonly entries; Date retains its exact input subtype/intersection shape and remains mutable through Date methods. Do not imply copy, freeze, validation, alias isolation, method purity or universal builtin immutability.
- `Result<Value, Error>` remains the exact two-branch discriminated union and is separate from readonly behavior.
- Keep modest compile-only type assertions file-local in the source files they verify, using private underscore-prefixed helpers. They are erased from runtime output and checked by ordinary TypeScript project builds; do not add a dedicated test file, harness, runtime test suite, or adoption in another package.
- This type-only package has no test command or runtime suite. Verify its type contracts with `pnpm exec tsc -b libs/types --pretty false`; root tooling owns lint and formatting.
