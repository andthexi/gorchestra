# Project Rules

## Source modules and tests

A module is the set of files that implement and test one functionality. For example, Nodes and resolvers are separate modules.

A module may stay in one source file only when it has no companion implementation files and its tests are embedded in that file. If a module has multiple files, or its tests are separate, organize it in a functionality-named directory containing its implementation and all related tests. Keep the package facade separate from internal modules.

## Module implementation

Prefer real class definitions for behavior-owning modules, encapsulating functionality and state behind the class (for example, `Node` and `NodeResolver`). Do not model a behavioral instance as a TypeScript type plus a separately returned object that is asserted to that type. Data-only types and interfaces remain appropriate; this is not a mandate to convert DTOs or unrelated modules into classes.

## Type and behavior checks

Use ordinary project TypeScript checking to enforce authored type contracts, plus behavior-focused runtime tests for observable behavior. Do not create dedicated compilation-only test files or negative-compile harnesses (for example, `node.type.test.ts`). When removing compilation-only scaffolding, preserve every meaningful runtime test it contains by moving it to the owning module's runtime tests. Do not weaken production types or runtime validation to remove test scaffolding.

Prefer Valleyed's native pipes for scalar and shape validation (for example `v.string()`, `v.min()`, `v.eq()`, `v.in()`, and `v.number().pipe(...)`) rather than reproducing those checks with `v.custom()`. When a native transform would change an accepted value, use a small `v.define()` adapter around the native validation to preserve the original value. Retain an explicit compatibility guard only when Valleyed's native acceptance is broader than the established contract.
