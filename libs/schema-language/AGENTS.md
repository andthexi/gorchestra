# Schema language package DOX

## Ownership and status

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package for shared Gorchestra schema Types and Rules. Its public facade composes the generic framework from `@gorchestra/schema`.
- Current implementation exports `language` and inferred `s = language.compile()` from `src/language/index.ts` through the package root; consumers reuse `s`. Keep the assembled Type catalog private. Depend on `@gorchestra/schema` through the workspace package, not sibling source paths.
- Keep Type authoring, value, and rule aliases file-local unless another module or public package contract needs them, following the [module-boundary and export rules](../../docs/RULES.md#module-boundaries-and-exports).
- Author shared catalog Types with `Type.from` and Validator-returning definition callbacks; public compilation returns Schemas through registered Language factories, while Type and Rule compiler callbacks remain internal. Composite validators must preserve complete child errors and prepend their field/index paths while composing successful child outputs into their returned values. Keep precise public authoring signatures for generated rule methods and composed values.

## Local contracts

- Successful non-primitive validation returns a new container, never the submitted object or array, including unchanged values. Box/Object construct new objects and List/Tuple construct new arrays from child Schema outputs without mutating input; primitive values need no explicit copy.
- Preserve Box/Object extra own properties, property descriptors, and prototypes. Validate every List/Tuple index, treating holes as `undefined`, and materialize successful outputs as own array elements; do not skip holes. Preserve complete child errors and paths. This is not a deep-clone requirement for unrelated extra property values.
- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep this package separate from Nodes and Core. It depends on `@gorchestra/schema` for ordinary dependency-safe checking. Root owns project references and declaration-only policy; keep output and build metadata in this package's own `node_modules/.cache`.
