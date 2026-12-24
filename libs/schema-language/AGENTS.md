# Schema language package DOX

## Ownership and status

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package containing Gorchestra's complete concrete Type, Rule, and Codec implementation, reused for validation throughout the project. Its public facade composes the generic framework from `@gorchestra/schema`.
- The package exports `language` and inferred `s = language.compile()`; keep the assembled Type catalog private. Depend on `@gorchestra/schema` through the workspace package, not sibling source paths.
- Keep Type authoring, value, and rule aliases file-local unless another module or public package contract needs them, following the [module-boundary and export rules](../../docs/RULES.md#module-boundaries-and-exports).
- Author the catalog with `Type.from` and Validator-returning definitions; keep helper aliases, catalog singletons and Type/Rule compiler callbacks internal. Composite validators use the Schema-supplied execution context to run and collect children in sync or async mode, preserving child outputs, nested paths, complete errors, and precise authoring signatures.
- `.validate(value)` is immediate and unavailable for known async Schemas; `.validateAsync(value)` always returns a Promise. Known async Schemas refuse sync execution before validators run; undeclared thenables are detected without retrying callbacks.
- Declare `async: true` only for a Rule or Type validator's own async work. Capability also includes declared Schema arguments and applied Rules; unapplied Rules do not promote. Object/tuple capability remains `boolean` for indeterminate child capabilities and exact for empty/sync/async cases.
- Capability discovery recurses through Schema, list, record and present optional arguments; arbitrary closure values are not discoverable. Restoration recomputes capability without running validators. Node dependency resolution and Engine/Node execution remain outside this package.
- `Language.from` requires explicit `types` and `codecs` maps. Codecs are opt-in serialization mechanisms; describing or restoring schemas does not encode or decode implicitly.

## Local contracts

- Successful non-primitive validation returns a new container, never the submitted object or array, including unchanged values. Box/Object construct new containers and List/Tuple construct new arrays from child Schema outputs without mutating input; primitive values need no explicit copy.
- Preserve Box/Object extra own properties, property descriptors, and prototypes. Validate every List/Tuple index, treating holes as `undefined`, and materialize successful outputs as own array elements; do not skip holes. Preserve complete child errors and paths. This is not a deep-clone requirement for unrelated extra property values.
- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep this package separate from Nodes and Core. It depends on `@gorchestra/schema` for ordinary dependency-safe checking. Root owns project references and declaration-only policy; keep output and build metadata in this package's own `node_modules/.cache`.
