# Schema language package DOX

## Ownership and status

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package for shared Gorchestra schema Types and Rules. Its public facade composes the generic framework from `@gorchestra/schema`.
- Current implementation exports `language` and inferred `s = language.compile()` from `src/language/index.ts` through the package root; consumers reuse `s`. Keep the assembled Type catalog private. Depend on `@gorchestra/schema` through the workspace package, not sibling source paths.
- Author shared catalog Types with `Type.from` and Validator-returning definition callbacks; public compilation returns Schemas. Composite validators use the Schema-supplied execution context to run and collect declared children in the selected sync or async mode, preserving nested paths, complete child errors, original values, and precise public authoring signatures.
- `.validate(value)` is immediate and statically unavailable on Schemas whose complete capability is async; `.validateAsync(value)` always returns a Promise and supports sync or async Schemas.
- A known async Schema refuses synchronous execution before invoking validators. Undeclared Promise-like returns are detected without retrying the callback.
- Declare `async: true` only for a Rule or Type validator's own async work. Complete capability also includes declared Schema arguments and applied Rules; available but unapplied Rules do not promote.
- Aggregate object and tuple capability remains `boolean` for indeterminate child capabilities; preserve exact empty/sync/async cases. Do not collapse generic child-dependent authoring to exact `true`, which incorrectly requires an own-async declaration during clean builds.
- Composite validators run and collect declared children through the Schema execution context. Keep one mode-aware implementation that preserves child error paths/order and the original value; do not call child `.validate` directly, unconditionally await, or duplicate sync and async Types.
- Descriptor discovery conservatively recurses through Schema, list, record and present optional arguments; arbitrary closure values are not discoverable. Restoration recomputes capability from its registered Type and Rule definitions without running validators as preparation.
- Node dependency resolution, NodeContract semantics and Engine/Node execution integration remain outside this package contract.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep this package separate from Nodes and Core. It depends on `@gorchestra/schema` for ordinary dependency-safe checking. Root owns project references and declaration-only policy; keep output and build metadata in this package's own `node_modules/.cache`.
