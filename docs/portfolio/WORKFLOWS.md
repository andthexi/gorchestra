# Workflows, Revisions, and Runs

**Design status:** Accepted domain/selection boundaries for a future Portfolio package, not current `libs/core` behavior or a delivered record/API schema.

## Separate identity, executable definition, and runtime configuration

A Workflow is a continuing identity with runtime configuration. Executable-definition edits create an immutable Workflow Revision; changing runtime settings does not itself create a Revision. No new Project layer is part of this design.

A Workflow Revision contains serializable Node construction data, not live functions, Pipes, Node instances, or Scope. Its imported definitions are pinned to exact immutable returned versions when accepted. A moving selector can select different versions for a later Revision, but must not redirect an already accepted Revision. The full AST shape and construction boundary are in [Nodes AST](../nodes/AST.md).

## Explicit selection and Run snapshot

A Workflow Run requires explicit selection of one exact immutable Workflow Revision; the new identity has no automatic “current” effect. At Run start, snapshot the Workflow's resolved runtime configuration, including its runtime concurrency policy, and retain it across restart. Later configuration edits affect only newly created Runs.

The public creation/selection methods, metadata, exact record schemas and identifier representation remain open. Existing Core record guarantees and ADRs stay current pending an explicit reconciliation and source migration; see [future work](FUTURE.md#existing-core-reconciliation).

## Preparation, acceptance, and execution are distinct

`prepareRevision` is one shared preparation operation for authored and already-pinned Revisions. It owns one detached `structuredClone` snapshot of caller data from entry through validation, acquisition, construction and result formation. It returns `{ valid: true, value: { revision, node } }`, where `revision` is prepared serializable data and `node` is executable construction. A returned validation failure is `{ valid: false, error: PipeError }`; acquisition/construction exceptions retain their own boundary. It has no authored/accepted mode or separate loader entrypoint. It does not execute code or persist records.

## Existing Core remains current

The future design does not claim that current Core records or guarantees have been migrated. Existing Core documentation, source and ADRs remain authoritative for the implemented package. Compatibility/reconciliation with Projects, Assets, Expeditions, Blueprints, Deliveries, Slices, Agent Interactions, external-effect authority, access, persistence, import/export and query guarantees remains open; see [future work](FUTURE.md#existing-core-reconciliation).
