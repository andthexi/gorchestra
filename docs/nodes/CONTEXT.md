# Nodes context

This glossary describes the accepted design vocabulary for a future Nodes package at `libs/nodes`; it is not evidence of an implemented package.

## Language

**Node**:
A reusable executable definition with required input/output processing and authored `run` behavior, and optional domain-error and continuation capabilities. InvocationHistory interprets its private composition alongside supplied execution records; a Node definition is not a particular execution.
_Avoid_: execution record

**Processed value**:
A value accepted and produced by the applicable declared pipe. Later composition reads the saved processed value; it does not re-run its producer's pipe to retrieve it.
_Avoid_: raw input, revalidated producer output

**Chain**:
An immutable extension of a Node definition that runs an initial stage followed by locally ordered Node steps, exposing an explicitly defined public result only after successful completion.
_Avoid_: separate Sequence type, dependency-inferred scheduler

**Step**:
A uniquely identified position in one chain's ordered local work. Its identifier is local to that chain; a nested chain retains its own step scope.
_Avoid_: global execution identifier, implicit data edge

**Step summary**:
The processed input and successful public output of an earlier step in the same chain, available by exact local identifier.
_Avoid_: mutable result map, ancestor or sibling-chain data

**InvocationHistory**:
A transient compiled view of execution-family records, preserving separate composition state per execution and determining local progression and child-completion joins. Authored execution produces a raw return; outcome processing establishes validated values, and read-only progression calculates which new Invocations are needed from those checkpoints and fresh family evidence. Concurrent local runs share pending execution; runtime ownership remains separate. The instance is not persisted or passed as a child request.
_Avoid_: shared Node execution state, worker claim, database record

**Composition scope**:
The path identifying a nested composition's Invocation bundle within one execution. Local initial/step/final stages belong to that scope; parent-child executions created by `callChildren` are a separate relationship.
_Avoid_: flattened step namespace, child-execution parent, Registry Scope

**Run path**:
A nonempty path identifying an execution and its ancestry on an Invocation. The first segment is the root execution ID supplied by the caller at admission; each later segment is the exact child ID supplied by its parent. The full path groups that execution's turns; child IDs alone are not globally unique.
_Avoid_: composition scope, sequence predecessor, separate parent field, last-segment-only identity

**Binding**:
An immutable live class instance retaining serializable selection/assembly instructions for one definition's local processed input and successful steps. Static input/step/literal/object/array factories construct Bindings; composition retains them instead of arbitrary input/return functions. Binding evaluation is scoped data selection, not authored execution.
_Avoid_: expression evaluator, ambient scope lookup

**Definition**:
A root-named Node AST value, either a Registry reference or a self-defined sequence, available in a root sequence's prepared Scope. Name lookup is distinct from execution-value lookup.
_Avoid_: invocation, global mutable registration

**Registry**:
A composed ordered set of backends used to acquire imported module/export values and exact identities for Node AST preparation.
_Avoid_: runtime result cache, dynamic fallback at every lookup

**Scope**:
A prepared captured name-to-definition view. Local names take precedence over globals, and runtime composition reads do not consult a changing Registry.
_Avoid_: parent execution-value scope, live Registry callback

**Node AST**:
Serializable construction data with two flat variants: a Registry `reference` identifies an existing Node by module/export/version, while a `sequence` declares input/output schemas, a final return binding and optional ordered steps. A root sequence may declare named definitions using the same reference/sequence union. It contains no executable functions or pipes, and execution arguments remain separate.
_Avoid_: stored execution record, live Node instance

## Relationships

- Code authors define reusable Nodes; immutable composition adds ordered work without mutating the source definition.
- A chain's initial execution owns processing its input. Step input Bindings select/assemble saved local processed values, and the child Node owns its own input processing.
- Raw authored returns and processed outcomes are distinct checkpoints; later Bindings and resumptions consume processed values, not raw return evidence.
- Nodes calculates new Invocations, including parent resumption, from compiled processed checkpoints and terminal child execution history; the consuming runtime verifies the outcome’s origin and settlement authority and supplies fresh guarded reads and atomic admission, not a separate child-completion supervisor algorithm.
- Preparing a Node AST acquires Registry references and constructs self-defined sequences. A root sequence's named definitions share its captured Scope; AST bindings remain local to their containing chain.
- The serializable Node representation is the reference/sequence AST union; registered definitions remain live behind the resolution boundary. Engine integration and restoration of permitted scopes remain separate runtime concerns.
- A nested chain is one outer step. Its internal progress is private; its processed input and public output are the outer summary.
- Preparation constructs reusable Node values; callers choose how and when to execute them and manage persistence or lifecycle around their runtime.
- These relationships describe accepted design, not implemented or qualified behavior.
