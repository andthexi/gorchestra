# Portfolio future work and deferrals

This page owns unresolved Portfolio/runtime boundaries. Accepted semantic requirements elsewhere do not imply a selected storage schema, public API, adapter capability or implementation.

## Nested undefined checkpoint

**Canonical unresolved issue.** Bindings may assemble a nested absent value and pass it unchanged to a receiving Pipe. If the Pipe preserves that value, ordinary JSON checkpointing is lossy: an own object field with `undefined` can disappear, and an array `undefined` may reload as `null`. A crash/restart can therefore alter the meaning the Pipe accepted.

No solution is selected: do not normalize before the receiving Pipe, strip members, substitute `null`, reject the value, or invent a storage encoding. Revisit before implementing or qualifying durable processed-value checkpoints that may contain nested absence. Test object-member ownership, array position and undefined/null distinction at input and return boundaries, crash after input save before execute, and restart without Pipe/effect replay. Nodes describes the binding side in [its future note](../nodes/FUTURE.md#nested-absence-at-a-checkpoint); this Portfolio section is canonical for persistence/recovery implications.

## Adapter and runtime qualification

- Qualify portable atomic multi-record transactions, transaction-scoped per-Run locks, fresh-read semantics and one authoritative storage clock. Equipped #207 is a dependency; no API/adapter is certified here.
- Validate saved-time Wait behavior and interruption/ownership semantics across hosts, including uncertain commit/readback. Loss of ownership is not proof that code physically stopped; uncertain persistence is not permission to replay it.
  A workflow-workflow composition/nested-run feature is not part of the selected path: there is no fallback or automatic nested workflow orchestration. Building nested workflow semantics would need an explicit future decision. The exact optional Package-mediated Workflow reuse/execution model and triggers remain deferred.

## Explicitly deferred or unselected

- Nested-undefined representation/rule: unresolved above; no normalization, rejection or encoding.
- Native user `Input` interaction and UI details.
- Cancellation signals/states and per-child early resume; current parent waits for all started children to terminate.
- Executable artifact/bundle representation, loading/provisioning and whether executable assets are serializable.
- Automatic pruning, compaction and runtime-history retention policy; current direction retains history and latest heartbeat only.
- Pool/worker/supervisor/broker API shape and implementation-specific physical capacity policy.
- Exact Portfolio public methods, persistent record schemas, error formatter, native runtime object/lifecycle handles.

## Existing Core reconciliation

Compatibility of this future Portfolio design with current Projects, Assets, Expeditions, Blueprints, Deliveries, Slices, Agent Interactions, Operation/Approval/Receipt authority, access and persistence/import/export/query guarantees remains open. Current `libs/core`, `docs/core/`, and their ADRs remain in effect; this migration does not change them or claim a cutover.
