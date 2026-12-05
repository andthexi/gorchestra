# Workflows, Revisions, and Runs

**Design status:** Accepted domain/selection boundaries for a future Portfolio package, not current `libs/core` behavior or a delivered record/API schema.

## Separate identity, executable definition, and runtime configuration

A Workflow is a continuing identity with runtime configuration. Executable-definition edits create an immutable Workflow Revision; changing runtime settings does not itself create a Revision. No new Project layer is part of this design.

A Workflow Revision contains the complete prepared serializable Node AST, including exact immutable identities for its explicitly declared definitions—not live functions, Pipes, constructed Nodes, or Scope. Runs use that saved prepared body; they do not re-resolve authored selectors or substitute undeclared definitions. Nodes has no ambient globals or built-in global module in this delivery. The immutable domain record is accepted/stored separately from AST preparation; it does not itself start execution. Nodes owns the generic AST and preparation rules; see [Complete prepared form](../nodes/AST.md#complete-prepared-form).

## Explicit selection and Run snapshot

A Workflow Run requires explicit selection of one exact immutable Workflow Revision; the new identity has no automatic “current” effect. At Run start, snapshot the Workflow's resolved runtime configuration, including its runtime concurrency policy, and retain it across restart. Later configuration edits affect only newly created Runs.

The public creation/selection methods, metadata, exact record schemas and identifier representation remain open. Existing Core record guarantees and ADRs stay current pending an explicit reconciliation and source migration; see [future work](FUTURE.md#existing-core-reconciliation).

## Preparation, acceptance, and execution are distinct

Nodes implements literal-only Registry preparation and InvocationHistory execution; Portfolio storage/selection and Engine freshness integration remain unimplemented.

To prepare a Workflow Revision, the Portfolio boundary passes its serializable Node AST to Nodes' `registry.resolve(ast)` operation. Registry owns one detached `structuredClone` snapshot of caller data from entry through validation, acquisition, construction and result formation. It handles authored selectors and already-pinned exact versions; there is no authored/accepted mode or separate loader entrypoint. The `{ status: "success", node, ast }` variant pairs executable behavior with its complete prepared AST. After narrowing that variant, Portfolio stores `result.ast` as the immutable Workflow Revision body, not the live Node. Resolution returns `{ status: "failure", error }` without a partial Node for validation, acquisition or construction failure, rather than throwing/rejecting. ResolutionError data remains a Nodes API decision. Resolution and serialization neither accept/store domain records nor execute Nodes. See [Registry resolution](../nodes/REGISTRY.md#ast-resolution-and-retained-prepared-form).

For example, resolving an authored AST yields success containing a Node and prepared AST; Portfolio saves the returned AST for the Revision body. A missing imported definition yields failure, so no Revision is accepted from that result. Later reconstruction resolves the saved body through the same result-returning boundary.

## Existing Core remains current

The future design does not claim that current Core records or guarantees have been migrated. Existing Core documentation, source and ADRs remain authoritative for the implemented package. Compatibility/reconciliation with Projects, Assets, Expeditions, Blueprints, Deliveries, Slices, Agent Interactions, external-effect authority, access, persistence, import/export and query guarantees remains open; see [future work](FUTURE.md#existing-core-reconciliation).
