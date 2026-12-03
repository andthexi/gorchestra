# Node AST and bindings

**Design status:** Accepted serialized-construction behavior for the future Nodes package; exact runtime schemas and implementation are not delivered. A Node AST is serializable construction data, not executable code. A caller may retain the prepared AST and manage its own records and runtime lifecycle.

## Shape and preparation boundary

A Node AST has required root `input` and `output` JSON Schemas and required `returns` Binding. `steps` is optional; omission means no authored child steps. `definitions` is optional and root-only; omission is an empty local definition set while shared globals remain available. A definition is either an imported definition (`def: "import"`) with module/export/optional authored selector, or an authored Node (`def: "node"`) with input/output schemas, optional ordered steps and required returns. Definition names are exact nonblank strings. References may name a later root definition; authored definition cycles fail before Registry acquisition. Both local definition forms override same-named globals.

Every step is flat: `{ id, type, input? }`. `type` names a definition in the completed Scope; optional `input` is a Binding evaluated in the parent chain. Omission means no Binding and no implicit parent-input forwarding. Step order is array order, not a graph inferred from bindings. Duplicate local step IDs fail full validation, and `.step` independently throws on duplicate direct construction.

`prepareNode(ast, registry)` takes one detached `structuredClone` snapshot of the caller's serializable AST at entry, then uses that snapshot through all validation, acquisition, construction and result formation. One operation handles authored selectors and already-pinned exact versions; there is no authored/accepted mode, separate loader entrypoint, or implicit persistence or execution. Successful preparation returns `{ valid: true, value: { ast, node } }`: `ast` is the prepared serializable Node AST, while `node` is the constructed executable root. A returned validation failure is `{ valid: false, error: PipeError }`; acquisition or direct construction exceptions retain their exception boundary.

The preparation stages are:

1. Validate definition shape and authored-reference cycles before Registry access.
2. Resolve/acquire all declared imports and create the captured Scope; exact returned versions replace selectors in the prepared AST.
3. Validate the full AST, all declared imports including unused ones and `instanceof Node`, and all definition/type references. An available non-Node export is rejected here, not hidden as missing or filled from another backend.
4. Construct every authored local definition and the root. Construction does not execute any Node, process child input or evaluate runtime Bindings.

Invalid data stops later stages. Scope details and Registry precedence/cache are in [Registry and Scope](REGISTRY.md).

An initial AST passthrough lets required input and final output schemas differ: a Node AST may accept a string, run a boolean-producing step, then validate a boolean return. The final output Pipe applies only at return, never to the initial string. With no steps, the required explicit `returns` Binding may select processed input, a literal, or another valid assembly; binding input is one example, not a restriction.

Each stage is also fail-closed: missing modules/exports or a non-Node imported export prevent preparation; registry operational failures stop preparation rather than becoming authored validation or triggering automatic retries. Local declarations override globals, while a missing explicit local override never falls through to the global implementation.

Every AST record is validated against its defined known keys before an object Pipe can strip fields. Unknown fields, including obsolete step fields such as `args`, are rejected with path-aware validation rather than silently discarded. This strict-key rule applies to AST records only; literal payloads and embedded JSON Schema data remain opaque to Binding/AST-key validation.

## Bindings

Binding AST uses `bind`: `input`, `step`, `literal`, `object`, or `array`.

- `input` reads this chain's saved processed initial input.
- `step` requires an exact local step ID and `channel: "input" | "output"`; it reads the saved processed value after that step succeeds.
- `literal` carries an opaque literal value.
- `object` has `fields`, each a Binding; `array` has `items`, each a Binding. Composite instructions recursively assemble values and have no `path`. Literal containers remain ordinary data, not nested Binding instructions.
- Only input and step bindings accept optional `path`, an array of exact string keys or integer array indices. Negative indices select from the end. Strings select own properties of non-null, non-array objects; numbers select array elements. No coercion, string/array indexing, dotted-path splitting, prototype traversal, rounding or truncation. An empty path selects the whole source.

Missing keys, invalid traversal and out-of-range indices fail as binding failures. Selecting an already accepted whole absent value is distinct from a missing path. A composite may pass an absent value as an object field or array element unchanged to the receiving Pipe; it must not strip, null-substitute, or JSON-normalize before that Pipe. The receiving Pipe owns validation/transformation of that assembled value. Its resulting payload must satisfy the recursive JSON contract, which excludes nested `undefined`; no additional scan, automatic null substitution or special encoding is added.

## Construction versus execution

For AST composition, the framework supplies an initial passthrough stage: the root input-schema Pipe processes the input once; a runtime host may retain that processed value, and the initial stage returns it internally. Authored steps follow, and the required final `returns` Binding is processed by the root output-schema Pipe only at finalization. This supports string input and boolean final output without running the boolean Pipe on the initial string. An empty-step AST can explicitly bind its processed input as its final result. There is no authored `initial` field or synthetic named step.

Bindings are evaluated at their runtime boundary, not during AST construction. Producer Pipes are not replayed to read saved processed values. The final output Pipe owns final result transformation/rejection. See [Composition](COMPOSITION.md) for code-authored chains.
