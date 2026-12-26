# Project Rules

## Source modules and tests

A module is the set of files that implement and test one functionality. For example, Nodes and resolvers are separate modules.

A module may stay in one source file only when it has no companion implementation files and its tests are embedded in that file. If a module has multiple files, or its tests are separate, organize it in a functionality-named directory containing its implementation and all related tests. Keep the package facade separate from internal modules.

When a package itself is the single functionality module, keep its implementation and companion tests as descriptively named siblings under `src/`, with `src/index.ts` as the separate public facade. Do not add a redundant functionality directory inside that package. Packages containing multiple functionality modules retain functionality-named directories.

Package-owned implementation and tests import their own package's modules through relative source paths, not through the package name. Imports from other packages and external consumer examples use those packages' public import surfaces. This keeps internal dependencies explicit without routing a package through its own facade. Existing explicitly scoped package-resolution verification contracts require a separate approved amendment before migration.

## Module boundaries and exports

Lower-level building blocks must not depend on higher-level abstractions, including through generic constraints or type extraction.

A module encapsulates its functionality and exposes only declarations actually needed by another module or an established public package contract. Keep variables, functions, types, and classes file-local by default; do not export them eagerly for hypothetical future use.

Keep implementation helpers out of module entry points and package facades. When multiple files need a helper, place it in the owning module's shared implementation file and import it directly. Companion tests alone do not justify widening the module entry point or package facade.

## Module implementation

Prefer real class definitions for behavior-owning modules, encapsulating functionality and state behind the class (for example, `Node` and `NodeResolver`). Do not model a behavioral instance as a TypeScript type plus a separately returned object that is asserted to that type. Data-only types and interfaces remain appropriate; this is not a mandate to convert DTOs or unrelated modules into classes.

Use JavaScript `#` fields and methods for private class state and behavior; do not use TypeScript `private` members or private parameter properties. TypeScript-private constructors remain the exception because JavaScript has no `#constructor`. Inference-oriented static factories such as `Node.from` may expose that constructor to TypeScript without adding a runtime token or construction gate.

## Type and behavior checks

Use ordinary project TypeScript checking to enforce authored type contracts, plus behavior-focused runtime tests for observable behavior. Do not create dedicated compilation-only test files or negative-compile harnesses (for example, `node.type.test.ts`). When removing compilation-only scaffolding, preserve every meaningful runtime test it contains by moving it to the owning module's runtime tests. Do not weaken production types or runtime validation to remove test scaffolding.

Test-only fixture modules use `<module>.fixtures.test.ts`, making their non-production role explicit. Pure test files may import fixtures at the top level. Implementation files must keep fixture value imports dynamic and inside their guarded `if (import.meta.vitest)` test block; reference fixture types there with inline `import('./module.fixtures.test.js').TypeName` rather than top-level imports. Never import fixtures from package facades or unguarded production code. Keep fixture modules in ordinary TypeScript checking, but exclude `**/*.fixtures.test.ts` from test-suite discovery so helpers are not collected as empty suites.

## Validation boundaries

Trust TypeScript definitions for ordinary internal function and constructor arguments. Do not duplicate those contracts with runtime shape, callable, or Pipe checks; Node authors are responsible for supplying correctly typed definitions and arguments.

Run runtime validation only at explicitly identified data boundaries, such as Node input before authored execution, client-to-API requests, and API-to-client responses. Use the owning Valleyed pipes for boundary validation and apply transformations only where that boundary explicitly requires them. An internal function call or argument forwarding is not, by itself, a validation boundary.

## Valleyed validation

Inspect Valleyed's available native pipes first and compose them for validation and transformations rather than reproducing their behavior. Native pipes are the default and are expected to cover almost all cases. Validation predicates should preserve accepted values; apply transforms such as `v.asTrimmed()` only at the specific boundary where normalization is intended, not globally to identifiers.

`v.custom()` and `.custom()` are allowed for additional predicates when native composition is insufficient; they do not require separate approval. Never add `v.define()` or `.define()` without the user's explicit prior approval for that specific use. If one appears necessary, explain the gap in native composition and obtain approval before implementing it. Do not use an adapter or helper to bypass this requirement.
