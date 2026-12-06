# Portfolio future work and deferrals

This page owns unresolved Portfolio/runtime boundaries. Accepted semantic requirements elsewhere do not imply a selected storage schema, public API, adapter capability or implementation.

## Adapter and runtime qualification

Host runtime interfaces, storage support/qualification and the runtime immutability mechanism belong to [execution engines #88](https://github.com/andthexi/gorchestra/issues/88); they are not needed for the current Nodes design slice. Requirements below remain future-engine requirements, not current-slice acceptance gates.

- Qualify portable atomic multi-record transactions, transaction-scoped per-Run locks, fresh-read semantics and one authoritative storage clock. Equipped #207 is a dependency; no API/adapter is certified here.
- Validate saved-time Wait behavior and interruption/ownership semantics across hosts, including uncertain commit/readback. Loss of ownership is not proof that code physically stopped; uncertain persistence is not permission to replay it.
  A workflow-workflow composition/nested-run feature is not part of the selected path: there is no fallback or automatic nested workflow orchestration. Building nested workflow semantics would need an explicit future decision. The exact optional Package-mediated Workflow reuse/execution model and triggers remain deferred. This excludes nested Workflow Runs, not Nodes’ `callChildren` child executions within a Workflow Run.

## Explicitly deferred or unselected

- Native user `Input` interaction and UI details.
- Cancellation signals/states and per-child early resume; current parent waits for all started children to terminate.
- Executable artifact/bundle representation, loading/provisioning and whether executable assets are serializable.
- Automatic pruning, compaction and runtime-history retention policy; current direction retains history and latest heartbeat only.
- Pool/worker/supervisor/broker API shape and implementation-specific physical capacity policy.
- Exact Portfolio public methods, persistent record schemas, error formatter, native runtime object/lifecycle handles.

## Existing Core reconciliation

Portfolio/Core migration is outside the current Nodes design scope and is not a blocker for it.

Compatibility of this future Portfolio design with current Projects, Assets, Expeditions, Blueprints, Deliveries, Slices, Agent Interactions, Operation/Approval/Receipt authority, access and persistence/import/export/query guarantees remains open. Current `libs/core`, `docs/core/`, and their ADRs remain in effect; this migration does not change them or claim a cutover.
