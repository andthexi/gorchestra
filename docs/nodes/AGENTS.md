# Nodes documentation

## Ownership

- `docs/nodes/` documents the accepted design for the future package targeted at `libs/nodes`; that package is not implemented.
- Nodes owns reusable Node definitions, composition, captured Registry/Scope behavior, and Node AST preparation. Its contracts describe generic construction and runtime values, independent of consuming-domain identities or durable persistence.
- `docs/nodes/` describes design, not working package usage. Do not imply code exists or that examples have been compiled or runtime-qualified.

## Navigation

- [Context](CONTEXT.md) — vocabulary and relationships.
- [Authoring](AUTHORING.md) — code-authored Node definitions.
- [Composition](COMPOSITION.md) — immutable chains and local step behavior.
- [Registry](REGISTRY.md) — import resolution and captured scope.
- [AST](AST.md) — serializable Node construction data and preparation.
- [Future](FUTURE.md) — unresolved questions and explicit deferrals.
- `adr/` — individual architectural decisions; read relevant records before changing their boundaries. Do not add an ADR README or decision inventory.

Keep each accepted behavior in its owning focused document. Context is glossary/relationships; Future records only unresolved matters and deferrals. Do not convert proposals into decisions or use these docs as implementation plans.
