# Portfolio context

This glossary describes accepted design language for a future Portfolio package at `libs/portfolio`. It does not replace current Core language or status in [`docs/core/`](../core/CONTEXT.md) and [`libs/core`](../../libs/core/README.md). Compatibility with existing Core records and guarantees remains open.

## Language

**Portfolio**:
The containing domain boundary for Workflows, immutable Workflow Revisions and Workflow Runs. This design does not add a Project layer.
_Avoid_: current Core migration already performed

**Workflow**:
An author-owned continuing identity with runtime configuration. Executable-definition changes create immutable Workflow Revisions; runtime-configuration changes are separate.
_Avoid_: mutable executable definition, implicit current Revision

**Workflow Revision**:
An immutable version of a Workflow's executable definition, whose serializable body is a prepared Node AST with imported definitions pinned to exact returned identities. The constructed Node, Scope and live exports are not stored as the AST. Preparation is separate from accepting/storing the Revision and does not start execution.
_Avoid_: live executable Node object, Workflow Run

**Workflow Run**:
A durable execution of one explicitly selected exact Workflow Revision, retaining the Workflow's resolved runtime-settings snapshot across resumes and restart.
_Avoid_: ambiguous generic Run record, newly resolved selector

**Stage execution**:
A stable initial or exact local step execution inside an enclosing chain execution. Each stage may own several start/resume invocation turns.
_Avoid_: invocation turn, flattened nested-chain step

**Invocation**:
One eligible start/resume turn for a stable stage execution, with saved input, continuation, outcome and processing progress.
_Avoid_: new stage on every resume

**Worker**:
A runtime participant claiming eligible persisted invocation work. It owns work only through guarded storage state; notifications do not grant ownership.
_Avoid_: authoritative local queue owner

**PoolManager**:
An application-lifetime component that discovers/coordinates runs and manages separate run-specific pools.
_Avoid_: one pool shared across Workflow Runs

**Child result**:
A scoped read of one child execution's saved state as none, pending, success, error or failure. It is not a caller-asserted generic value.
_Avoid_: child enumeration API, execution-effect retry signal

**Storage clock**:
The persistence adapter's time authority used for saved acceptance and due-time comparisons. Adapter qualification and a concrete API remain open.
_Avoid_: worker-local wall clock as authoritative

## Relationships

- A Workflow Run selects one exact immutable Workflow Revision and snapshots its Workflow runtime settings at start.
- A chain owns stable initial/step stage executions. Start/resume invocations belong to a stage; a nested chain remains private and exposes one outer result.
- Persisted execution state and transaction/ownership guards, not worker memory or wakeup hints, govern admission and recovery.
- PoolManager lifetime is application-wide, but each Workflow Run receives its own pool. Physical pool capacity and persisted per-run concurrency are distinct.
- This proposed Portfolio target does not silently reconcile or remove current Core's Projects, Expeditions, Deliveries, Operations or ADR contracts.
