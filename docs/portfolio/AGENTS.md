# Portfolio documentation

## Ownership

- `docs/portfolio/` documents the accepted design for a future revamp of Core, targeted at `libs/portfolio`; that package is not implemented.
- Portfolio owns Workflow identity/configuration, immutable Workflow Revisions whose serializable body is a prepared Node AST, durable Workflow Runs, and their processing. Nodes owns reusable definitions, composition and generic Node AST preparation; see [Nodes context](../nodes/CONTEXT.md).
- This target design does not migrate or replace current Core. [`docs/core/`](../core/CONTEXT.md) and [`libs/core`](../../libs/core/README.md) continue to describe the implemented package and its contracts until source migration. Compatibility and reconciliation remain open where stated.
- `docs/portfolio/` describes design, not working package usage. Do not imply code exists or that examples have been compiled or runtime-qualified.
- Keep execution aligned with Nodes’ shared InvocationHistory flow: transient `next()` instructions, admitted-stage preparation, independent finalizer Invocations where required, and separate execution `run` versus composition `scope` identity. Do not restore separate chain/execute work dispatch or pre-admission factory evaluation.

## Navigation

- [Context](CONTEXT.md) — vocabulary and relationships.
- [Workflows](WORKFLOWS.md) — Workflow configuration, Revision selection, and preparation/storage boundary.
- [Execution](EXECUTION.md) — durable stage executions, invocation turns, and processing.
- [Pools](POOLS.md) — run-specific pools and application-lifetime management.
- [Future](FUTURE.md) — unresolved questions and explicit deferrals.

Keep each accepted behavior in its owning focused document. Context is glossary/relationships; Future records only unresolved matters and deferrals. Do not convert proposals into decisions or use these docs as implementation plans.
