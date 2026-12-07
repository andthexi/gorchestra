# Nodes context

This glossary defines Nodes vocabulary and relationships, independent of consuming-domain storage or worker APIs.

## Language

**Node**:
A reusable executable definition. An authored Node has an output contract and `run` behavior, optional input, and independent domain-error/continuation capabilities. A Sequence is a framework-owned Node definition composing explicit work. Neither is a particular execution.
_Avoid_: execution record

**Processed value**:
A value established by boundary validation and supported schema defaults. Later composition reads the saved processed value; it does not re-run its producer's validator or authoring Pipe to retrieve it.
_Avoid_: raw input, revalidated producer output

**Sequence**:
A complete reusable Node definition with its own optional input boundary, explicit public output/return and ordered local steps. Framework initial entry establishes input; authored work belongs to explicit steps, followed by finalization. Immutable extension preserves the source definition.
_Avoid_: incomplete builder, authored initial callback, dependency-inferred scheduler

**Step**:
A uniquely identified position in one sequence's ordered local work. Its identifier is local to that sequence; a nested sequence retains its own step scope.
_Avoid_: global execution identifier, implicit data edge

**Step summary**:
The successful public output and, when declared, processed input of an earlier step in the same sequence, available by exact local identifier.
_Avoid_: mutable result map, ancestor or sibling-sequence data

**Binding accumulator**:
The deeply readonly-typed local processed input, when declared, and successful step summaries visible to a Binding at its definition's declaration boundary. Evaluation uses detached snapshots; nested internals and later appended steps do not enlarge that boundary.
_Avoid_: mutable History handle, global execution results, nested private steps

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
A reusable value-producing definition evaluated against a local Binding accumulator. Literal/input/step/object/array forms select or assemble values; consumer-defined forms may perform repeat-safe synchronous calculations. Construction and evaluation are distinct, and external effects are not Binding work.
_Avoid_: persisted execution value, ambient scope lookup, effectful action

**Definition**:
A root-named Node AST value, either a Registry reference or a self-defined sequence, available in a root sequence's prepared Scope. Name lookup is distinct from execution-value lookup.
_Avoid_: invocation, global mutable registration

**NodeContract**:
A validation-intended code-authoring Pipe with one JSON type entering and leaving it. Input, output, continuation and error each declare an independent contract; its exported JSON Schema defines runtime validation, not executable transformation behavior.
_Avoid_: runtime transformer, serialized function, separate schema language

**Registry**:
A boundary resolving serializable Node ASTs into paired executable Nodes and prepared AST data, using ordered backends for imported module/export values and exact identities. Resolution constructs definitions; it does not execute them.
_Avoid_: runtime result cache, dynamic fallback at every lookup

**Scope**:
A prepared captured view of explicitly declared root definitions. Runtime composition reads do not consult a changing Registry or an ambient namespace.
_Avoid_: parent execution-value scope, live Registry callback

**Node AST**:
Serializable construction data with two flat variants: a Registry `reference` identifies an existing Node by module/export/version, while a `sequence` declares an optional input schema, an output schema, a final return binding and optional ordered steps. Sequence contracts are JSON Schema Draft 2020-12, compiled to Ajv validators; omitted input declares no input while retaining preparation. A root sequence may declare named definitions using the same reference/sequence union. It contains no executable functions or validators, and execution arguments remain separate.
_Avoid_: stored execution record, live Node instance

**Prepared Node AST**:
The validated, resolved serializable Node definition used for runs, with explicitly declared Registry references pinned to exact immutable identities. It is independent of later selector resolution but still requires the referenced executable code to be available.
_Avoid_: unresolved authored definition, executable bundle, live Scope

## Relationships

- Code authors define reusable Nodes; immutable composition adds ordered work without mutating the source definition.
- A sequence's framework initial entry owns establishing its declared input or absence. An input-present child requires an explicit Binding; a no-input child forbids one. Each child owns its own input processing.
- Raw authored returns and processed outcomes are distinct checkpoints; later Bindings and resumptions consume processed values, not raw return evidence.
- Nodes calculates new Invocations, including parent resumption, from compiled processed checkpoints and terminal child execution history; the consuming runtime verifies the outcome’s origin and settlement authority and supplies fresh guarded reads and atomic admission, not a separate child-completion supervisor algorithm.
- Registry resolves a Node AST by acquiring references and constructing self-defined sequences. The success result pairs the executable Node with its prepared AST for persistence. A root sequence's named definitions share its captured Scope; AST bindings remain local to their containing sequence.
- Each execution retains its prepared definition beside raw input on the first root initial-start Invocation; later work reuses it without a caller-supplied live Node. Node-requiring execution inputs and child-call outputs carry prepared reference/sequence ASTs, not live Nodes or unresolved authored definitions. Asynchronous InvocationHistory compilation resolves the saved definitions through the host context Registry before work begins. Authored callbacks receive a restricted context without Registry access; Engine freshness/transaction integration and permitted-scope restoration remain separate runtime concerns.
- A nested sequence is one outer step. Its internal progress is private; its processed input and public output are the outer summary.
- Preparation constructs reusable Node values; callers choose how and when to execute them and manage persistence or lifecycle around their runtime.
- Consumers own persistence, authorization and worker lifecycle; Nodes owns reusable definitions and deterministic progression over supplied evidence.
