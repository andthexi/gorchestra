# Schema language package DOX

## Ownership and status

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package for shared Gorchestra schema Types and Rules. Its public facade composes the generic framework from `@gorchestra/schema`.
- Current implementation exports `language` and inferred `s = language.compile()` from `src/language/index.ts` through the package root; consumers reuse `s`. Keep the assembled Type catalog private. Depend on `@gorchestra/schema` through the workspace package, not sibling source paths.
- Keep Type authoring, value, and rule aliases file-local unless another module or public package contract needs them, following the [module-boundary and export rules](../../docs/RULES.md#module-boundaries-and-exports).
- Author the catalog with Validator-returning `Type.from` definitions; keep helper authoring aliases and catalog singletons file-local unless another module or public package contract needs them. Public compilation returns Schemas through registered Language factories, while Type and Rule compiler callbacks remain internal. Composite validators use the Schema-supplied execution context to run and collect declared children in the selected sync or async mode, preserving child outputs, nested paths, complete errors, and precise authoring signatures.
- `.validate(value)` is immediate and statically unavailable on Schemas whose complete capability is async; `.validateAsync(value)` always returns a Promise and supports sync or async Schemas. Known async Schemas refuse sync execution before validators run; undeclared thenables are detected without retrying callbacks.
- Declare `async: true` only for a Rule or Type validator's own async work. Complete capability also includes declared Schema arguments and applied Rules; available but unapplied Rules do not promote. Object and tuple capability remains `boolean` for indeterminate child capabilities while preserving exact empty/sync/async cases.
- Descriptor discovery conservatively recurses through Schema, list, record and present optional arguments; arbitrary closure values are not discoverable. Restoration recomputes capability from registered Type and Rule definitions without running validators as preparation.
- Node dependency resolution, NodeContract semantics and Engine/Node execution integration remain outside this package contract.

## Local contracts

- Successful non-primitive validation returns a new container, never the submitted object or array, including unchanged values. Box/Object construct new containers and List/Tuple construct new arrays from child Schema outputs without mutating input; primitive values need no explicit copy.
- Preserve Box/Object extra own properties, property descriptors, and prototypes. Validate every List/Tuple index, treating holes as `undefined`, and materialize successful outputs as own array elements; do not skip holes. Preserve complete child errors and paths. This is not a deep-clone requirement for unrelated extra property values.
- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep this package separate from Nodes and Core. It depends on `@gorchestra/schema` for ordinary dependency-safe checking. Root owns project references and declaration-only policy; keep output and build metadata in this package's own `node_modules/.cache`.
