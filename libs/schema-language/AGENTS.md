# Schema language package DOX

## Ownership and status

- `libs/schema-language` is the private ESM `@gorchestra/schema-language` package for shared Gorchestra schema Types and Rules. Its public facade composes the generic framework from `@gorchestra/schema`.
- Current implementation exports `language`, inferred `s = language.compile()`, and `createLanguage(codecs)` from `src/language/index.ts` through the package root; consumers reuse `s`, while server/client catalogs can be assembled with the same Types and explicitly supplied codec instances. `language` registers `json` and `devalue`; select one by key at each persistence/transport boundary, with no default. Keep the assembled Type catalog private. Depend on `@gorchestra/schema` through the workspace package, not sibling source paths.
- The package-local `src/codecs/` module implements JSON-safe-value and devalue codecs. `devalue` is a pinned direct dependency; preserve compatible reading for its registered key. Keep codec behavior in the owning Language package, not the generic framework.
- Author shared catalog Types with `Type.from` and Validator-returning definition callbacks; public compilation returns Schemas through registered Language factories, while Type and Rule compiler callbacks remain internal. Composite validators must preserve complete child errors and prepend their field/index paths; retain precise public authoring signatures for generated rule methods and composed values.

## Local contracts

- Follow repository package conventions: source exports, package-local Vitest config, and one root-extended TypeScript project containing owned source, tests, and tool config. Internal implementation and tests import source modules through relative paths.
- Keep this package separate from Nodes and Core. It depends on `@gorchestra/schema` for ordinary dependency-safe checking. Root owns project references and declaration-only policy; keep output and build metadata in this package's own `node_modules/.cache`.
