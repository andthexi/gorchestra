# @gorchestra/types

Private type-only foundation package for shared type contracts. It currently exposes `DeepReadonly<T>` and `Result<Value, Error>` from `@gorchestra/types`; no runtime utilities are exported.

`DeepReadonly<T>` provides a compile-time readonly view of recursive data properties:

```ts
import type { DeepReadonly, Result } from '@gorchestra/types'

type ReadonlyPayload = DeepReadonly<{ metadata: { label: string } }>
type Lookup = Result<ReadonlyPayload, 'missing'>
```

It does not copy, freeze, validate or isolate a value: mutable aliases retain their effects. Callable signatures are preserved unchanged, including attached properties, so those properties are not made readonly. Maps and sets are exposed as `ReadonlyMap` and `ReadonlySet` with recursively readonly entries. A `Date` remains its exact input subtype and its mutating methods remain available. Other class surfaces receive readonly accessible properties, but private state and method behavior are not protected. This is not a universal immutable-builtins guarantee.

`Result<Value, Error>` is exactly `{ ok: true; value: Value } | { ok: false; error: Error }`. It is independent from `DeepReadonly<T>` and does not make either branch's contents readonly.

This package defines shared contracts only. Adoption by other packages is deferred and is not part of this package's implementation.

File-local type assertions in the source files check these contracts during the ordinary TypeScript project build. They emit no runtime code; this type-only package has no runtime test suite or test command. Verify with `pnpm exec tsc -b libs/types --pretty false`.
