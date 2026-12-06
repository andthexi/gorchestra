# Portfolio documentation

## Ownership

- `docs/portfolio/` documents the accepted design for a future revamp of Core, targeted at `libs/portfolio`; that package is not implemented.
- Portfolio owns Workflow identity/configuration, immutable Workflow Revisions whose serializable body is a prepared Node AST, durable Workflow Runs, and their processing. Nodes owns reusable definitions, composition and generic Node AST preparation; see [Nodes context](../nodes/CONTEXT.md).
- Save and run the complete prepared AST, including required exact versions for explicitly declared root definitions. Restoration must not re-resolve authored selectors or substitute undeclared definitions. Nodes has no ambient globals or built-in global module in this delivery; live executable values and validators are not persisted in the AST.
- Node-requiring execution inputs and child-call requests/admissions carry prepared ASTs. Preserve the saved definition through return/processing/admission; do not resolve selectors during outcome processing or progression. Engine reconstruction still validates permitted scope and exact identity.
- Initial admission atomically persists prepared `stage.node` beside raw `stage.input` on each execution's first root-scope initial start, including child executions. Later host run/recovery calls use the saved definition rather than a caller Node instance; subsequent stages/resumes do not copy or replace it. Supply Registry on the host compilation context, not a live Node map; async InvocationHistory compilation resolves every represented execution's saved AST upfront. Authored callbacks do not receive Registry. Keep backend I/O outside short storage transactions; Engine preload/freshness protocol and API/failure handling remain #88 work.
- Obtain the prepared AST from `result.ast` in `registry.resolve(ast)` success, alongside the executable `result.node`. Registry owns validation/acquisition/construction; Portfolio owns acceptance/storage and run lifecycle. The implemented Nodes package has no standalone `prepareNode` operation or `Node.toAST()`; persist the AST, not the live Node. Registry resolution failures are result variants, not throws/rejections; success contains `node` and `ast`, failure contains `error`; ResolutionError data remains a Nodes decision.
- This target design does not migrate or replace current Core. [`docs/core/`](../core/CONTEXT.md) and [`libs/core`](../../libs/core/README.md) continue to describe the implemented package and its contracts until source migration. Compatibility and reconciliation remain open where stated.
- `docs/portfolio/` describes design, not working package usage. Do not imply code exists or that examples have been compiled or runtime-qualified.
- Keep execution aligned with Nodes’ shared InvocationHistory flow: transient `next()` instructions, admitted-stage preparation, independent finalizer Invocations where required, and separate execution `run` versus composition `scope` identity. Do not restore separate chain/execute work dispatch or pre-admission factory evaluation.
- Payload validation/defaulting uses Nodes' retained Ajv2020 validators; code-authored NodeContracts supply types/schema export, not executable Pipe transformations. Apply defaults to detached local copies, preserve raw evidence and prior summaries, and checkpoint established values without producer-validator replay. Nodes owns schema/Ajv policy; current Core remains unchanged.

## Navigation

- [Context](CONTEXT.md) — vocabulary and relationships.
- [Workflows](WORKFLOWS.md) — Workflow configuration, Revision selection, and preparation/storage boundary.
- [Execution](EXECUTION.md) — durable stage executions, invocation turns, and processing.
- [Pools](POOLS.md) — run-specific pools and application-lifetime management.
- [Future](FUTURE.md) — unresolved questions and explicit deferrals.

Keep each accepted behavior in its owning focused document. Context is glossary/relationships; Future records only unresolved matters and deferrals. Do not convert proposals into decisions or use these docs as implementation plans.
