# Nodes context

This glossary describes the accepted design vocabulary for a future Nodes package at `libs/nodes`; it is not evidence of an implemented package. Workflow and durable run records belong to Portfolio, not Nodes.

## Language

**Node**:
A reusable executable definition with required input/output processing and execution behavior, and optional domain-error and continuation capabilities. A Node definition is not a particular execution.
_Avoid_: execution record, persisted Workflow Run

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

**Binding**:
A serializable instruction for selecting or assembling values from one definition's local processed input and successful steps. It is data selection, not arbitrary code.
_Avoid_: expression evaluator, ambient scope lookup

**Definition**:
A root-named authored Node AST or imported Node declaration available in one prepared Revision scope. Name lookup is distinct from execution-value lookup.
_Avoid_: invocation, global mutable registration

**Registry**:
A composed ordered set of backends used to acquire imported module/export values and exact identities for Revision preparation.
_Avoid_: runtime result cache, dynamic fallback at every lookup

**Scope**:
A prepared captured name-to-definition view. Local names take precedence over globals, and runtime composition reads do not consult a changing Registry.
_Avoid_: parent execution-value scope, live Registry callback

**Workflow Revision AST**:
Serializable root construction data containing required input/output schemas and final return binding, optional named definitions, and optional ordered steps. It contains no executable functions or pipes.
_Avoid_: stored Workflow Run, live Node instance

## Relationships

- Code authors define reusable Nodes; immutable composition adds ordered work without mutating the source definition.
- A chain's initial execution owns processing its input. Step input factories read saved `{initial, steps}` summaries, and the child Node owns its own input processing.
- A prepared Revision resolves imported definitions into a captured Scope; AST bindings remain local to their containing chain.
- A nested chain is one outer step. Its internal progress is private; its processed input and public output are the outer summary.
- Nodes supplies prepared construction behavior. Portfolio stores immutable Workflow Revision data and owns durable Workflow Run processing.
- These relationships describe accepted design, not implemented or qualified behavior.
