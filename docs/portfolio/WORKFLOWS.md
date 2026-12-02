# Workflows, Revisions, and Runs

**Design status:** Accepted domain/selection boundaries for a future Portfolio package, not current `libs/core` behavior or a delivered record/API schema.

## Separate identity, executable definition, and runtime configuration

A Workflow is a continuing identity with runtime configuration. Executable-definition edits create an immutable Workflow Revision; changing runtime settings does not itself create a Revision. No new Project layer is part of this design.

A Workflow Revision contains the prepared serializable Node AST, including exact immutable identities for its imported definitions—not live functions, Pipes, constructed Nodes, or Scope. The immutable domain record is accepted/stored separately from AST preparation; it does not itself start execution. Nodes owns the generic AST and preparation rules; see [Nodes AST](../nodes/AST.md).

## Explicit selection and Run snapshot

A Workflow Run requires explicit selection of one exact immutable Workflow Revision; the new identity has no automatic “current” effect. At Run start, snapshot the Workflow's resolved runtime configuration, including its runtime concurrency policy, and retain it across restart. Later configuration edits affect only newly created Runs.

The public creation/selection methods, metadata, exact record schemas and identifier representation remain open. Existing Core record guarantees and ADRs stay current pending an explicit reconciliation and source migration; see [future work](FUTURE.md#existing-core-reconciliation).

## Preparation, acceptance, and execution are distinct

To prepare a Workflow Revision, the Portfolio boundary passes its serializable Node AST and a Registry to Nodes' shared `prepareNode(ast, registry)` operation. The operation owns one detached `structuredClone` snapshot of caller data from entry through validation, acquisition, construction and result formation. It handles authored selectors and already-pinned exact versions; there is no authored/accepted mode or separate loader entrypoint. Success returns `{ valid: true, value: { ast, node } }`: Portfolio stores the prepared `ast` as the immutable Workflow Revision body, not the constructed live Node. A returned validation failure is `{ valid: false, error: PipeError }`; acquisition/construction exceptions retain their exception boundary. Preparation neither accepts/stores domain records nor executes code.

## Existing Core remains current

The future design does not claim that current Core records or guarantees have been migrated. Existing Core documentation, source and ADRs remain authoritative for the implemented package. Compatibility/reconciliation with Projects, Assets, Expeditions, Blueprints, Deliveries, Slices, Agent Interactions, external-effect authority, access, persistence, import/export and query guarantees remains open; see [future work](FUTURE.md#existing-core-reconciliation).
