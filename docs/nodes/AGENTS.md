# Nodes documentation

## Ownership

- `docs/nodes/` documents the accepted design for the future package targeted at `libs/nodes`; that package is not implemented.
- Nodes owns reusable Node definitions and composition, captured Registry/Scope behavior, and Workflow Revision AST construction. Portfolio owns Workflow records and durable Workflow Run processing; see [Portfolio context](../portfolio/CONTEXT.md).
- `docs/nodes/` describes design, not working package usage. Do not imply code exists or that examples have been compiled or runtime-qualified.
- `docs/core/` remains the current Core documentation until source migration; do not change or silently supersede its contracts here.

## Navigation

- [Context](CONTEXT.md) — vocabulary and relationships.
- [Authoring](AUTHORING.md) — code-authored Node definitions.
- [Composition](COMPOSITION.md) — immutable chains and local step behavior.
- [Registry](REGISTRY.md) — import resolution and captured scope.
- [AST](AST.md) — serializable Revision construction data.
- [Future](FUTURE.md) — unresolved questions and explicit deferrals.

Keep each accepted behavior in its owning focused document. Context is glossary/relationships; Future records only unresolved matters and deferrals. Do not convert proposals into decisions or use these docs as implementation plans.
