# Node AST and bindings

**Design status:** Accepted serialized-construction behavior for the future Nodes package; exact runtime schemas and implementation are not delivered. A Node AST is serializable construction data, not executable code. A caller may retain the prepared AST and manage its own records and runtime lifecycle.

## Shape and preparation boundary

A Node AST is a flat discriminated union with `type: "reference"` or `type: "sequence"`. The same union describes a standalone Node and every named value in `definitions`; there is no separate `def` discriminator or import-definition representation.

- A `reference` selects a registered Node using `module`, `export`, and optional authored `version`. Registry supplies its existing behavior, input/output Pipes and optional capabilities; these are not duplicated in the AST. Preparation pins the exact returned version. Selector interpretation and exact-identity acquisition follow [Registry and Scope](REGISTRY.md); the concrete serialized distinction between authored selectors and prepared identities remains to be finalized.
- A `sequence` constructs a Node with required `input` and `output` JSON Schemas and required `returns` Binding. `steps` is optional; omission means no authored steps. Locally authored sequences compose other Nodes; they do not embed executable callbacks or Pipes.

`definitions` is optional and belongs only to a root sequence; omission is an empty local definition set while shared globals remain available. Each value is a reference or a sequence, with no additional definition wrapper. Nested sequences cannot declare another definitions map. Definition names are exact nonblank strings. References through step names may name a later root definition; authored definition cycles fail before Registry acquisition. Both local forms override same-named globals. A Registry reference identifies a module/export, not a name in this definitions map; a step's `type` selects a scoped definition name.

Execution input remains separate from the reusable Node AST. A sequence's `input` field is its JSON Schema, not the argument value for an execution.

### Examples

A standalone registered Node needs no synthetic sequence wrapper:

```ts
{
  type: "reference",
  module: "review-tools",
  export: "Review",
  version: "release-7",
}
```

Assuming the registered Review accepts a string and returns a boolean, the following root sequence combines a Registry reference and a self-defined sequence in one captured Scope:

```ts
{
  type: "sequence",
  input: { type: "string" },
  output: { type: "boolean" },
  definitions: {
    Review: {
      type: "reference",
      module: "review-tools",
      export: "Review",
      version: "release-7",
    },
    ReviewedDocument: {
      type: "sequence",
      input: { type: "string" },
      output: { type: "boolean" },
      steps: [
        { id: "review", type: "Review", input: { bind: "input" } },
      ],
      returns: { bind: "step", step: "review", channel: "output" },
    },
  },
  steps: [
    { id: "reviewed", type: "ReviewedDocument", input: { bind: "input" } },
  ],
  returns: { bind: "step", step: "reviewed", channel: "output" },
}
```

These are design examples, not executed SDK usage. The root passes input explicitly to ReviewedDocument, whose bindings read only its own processed input and step results. The parent receives only its public boolean result.

Every step is flat: `{ id, type, input? }`. `type` names a definition in the completed Scope; optional `input` is a Binding evaluated in the parent chain. Omission means no Binding and no implicit parent-input forwarding. Step order is array order, not a graph inferred from bindings. Duplicate local step IDs fail full validation, and `.step` independently throws on duplicate direct construction.

`prepareNode(ast, registry)` takes one detached `structuredClone` snapshot of the caller's serializable AST at entry, then uses that snapshot through all validation, acquisition, construction and result formation. One operation handles authored selectors and already-pinned exact versions; there is no authored/accepted mode, separate loader entrypoint, or implicit persistence or execution. Successful preparation returns `{ valid: true, value: { ast, node } }`: `ast` is the prepared serializable Node AST, while `node` is the constructed executable root. A returned validation failure is `{ valid: false, error: PipeError }`; acquisition or direct construction exceptions retain their exception boundary.

The preparation stages are:

1. Validate definition shape and authored-reference cycles before Registry access.
2. Resolve/acquire Registry references and create the captured Scope for a sequence; exact returned versions replace selectors in the prepared AST. A standalone reference acquires its selected export without inventing a sequence wrapper.
3. Validate the full AST, every declared Registry reference including unused ones and `instanceof Node`, and all scoped step/type references. An available non-Node export is rejected here, not hidden as missing or filled from another backend.
4. Construct every authored local sequence and the root, or return the acquired Node for a root reference. Construction does not execute any Node, process child input or evaluate runtime Bindings.

Invalid data stops later stages. Scope details and Registry precedence/cache are in [Registry and Scope](REGISTRY.md).

An initial sequence passthrough lets required input and final output schemas differ: a sequence may accept a string, run a boolean-producing step, then validate a boolean return. The final output Pipe applies only at return, never to the initial string. With no steps, the required explicit `returns` Binding may select processed input, a literal, or another valid assembly; binding input is one example, not a restriction.

Each stage is also fail-closed: missing modules/exports or a non-Node imported export prevent preparation; registry operational failures stop preparation rather than becoming authored validation or triggering automatic retries. Local declarations override globals, while a missing explicit local override never falls through to the global implementation.

Every AST record is validated against its defined known keys before an object Pipe can strip fields. Unknown fields, including obsolete step fields such as `args`, are rejected with path-aware validation rather than silently discarded. This strict-key rule applies to AST records only; literal payloads and embedded JSON Schema data remain opaque to Binding/AST-key validation.

## Bindings

Binding AST uses `bind`: `input`, `step`, `literal`, `object`, or `array`.

### Live Binding class

`Binding` is an immutable class. Its static methods `Binding.input`, `Binding.step`, `Binding.literal`, `Binding.object` and `Binding.array` each create a new Binding instance. Object fields and array items contain other Binding instances; literal containers remain ordinary JSON data. Construction records selection/assembly instructions without evaluating execution values.

The live instance retains the structured description needed to serialize back to the Binding AST. AST reconstruction creates Binding instances rather than arbitrary input/return callbacks. Code-authored `.step(id, node, inputBinding)` and `.returns(outputPipe, returnBinding)` accept these live instances instead of factories; no callback escape hatch is selected. Bindings evaluate only at the existing preparation/finalization boundaries and read detached, scope-local processed values without producer-Pipe replay. Exact AST conversion/evaluation method names and generic signatures remain implementation/design details, not additional selected APIs.

The accepted static factory call forms are:

```ts
Binding.input(path?)
Binding.step(stepId, channel, path?)
Binding.literal(value)
Binding.object(fields)
Binding.array(items)
```

`channel` is required and is exactly `"input" | "output"`, with no default. Only `input` and `step` accept an optional path, typed as a readonly array of string keys or integer array indices. Omitted path or `[]` selects the whole source value. Object fields and array items must be live Binding instances; literal values are ordinary JSON, not instructions inferred from their keys. These are accepted argument forms, not complete exported TypeScript declarations.

Example static calls and their corresponding serialized values are:

| Static call                                               | Binding AST                                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `Binding.input()`                                         | `{ bind: "input" }`                                                               |
| `Binding.step("review", "output")`                        | `{ bind: "step", step: "review", channel: "output" }`                             |
| `Binding.literal("Draft")`                                | `{ bind: "literal", value: "Draft" }`                                             |
| `Binding.object({ document: Binding.input() })`           | `{ bind: "object", fields: { document: { bind: "input" } } }`                     |
| `Binding.array([Binding.input(), Binding.literal(null)])` | `{ bind: "array", items: [{ bind: "input" }, { bind: "literal", value: null }] }` |

Path examples preserve the same instruction in both live and serialized forms:

```ts
Binding.input(['document', 'title'])
// { bind: 'input', path: ['document', 'title'] }

Binding.step('review', 'output', ['decision'])
// { bind: 'step', step: 'review', channel: 'output', path: ['decision'] }

Binding.step('reviews', 'output', [-1, 'approved'])
// { bind: 'step', step: 'reviews', channel: 'output', path: [-1, 'approved'] }
```

Preserve precise selected-value types, legal prior-step identifiers, path-selected types and receiving-Pipe compatibility when implementing the class; do not replace those constraints with caller-asserted arbitrary generics. The Binding class, variants, factory argument forms and existing traversal semantics are settled. Concrete generic declarations and conversion/evaluation method names remain work without reopening that behavior.

For a Review Node accepting `{ document: string }` and returning boolean, a chain can explicitly select its original processed string input:

```ts
DocumentNode.step('review', ReviewNode, Binding.object({ document: Binding.input() })).returns(
	booleanPipe,
	Binding.step('review', 'output'),
)
```

This is design syntax, not an implemented or compile-verified SDK example. `Binding.input()` selects initial processed input, not the initial authored output. Static factory construction does not itself establish which execution's data a Binding may read; the owning composition supplies that scope and declaration-time visibility.

### Selection and traversal

- `input` reads this chain's saved processed initial input.
- `step` requires an exact local step ID and `channel: "input" | "output"`; it reads the saved processed value after that step succeeds.
- `literal` carries an opaque literal value.
- `object` has `fields`, each a Binding; `array` has `items`, each a Binding. Composite instructions recursively assemble values and have no `path`. Literal containers remain ordinary data, not nested Binding instructions.
- Only input and step bindings accept optional `path`, an array of exact string keys or integer array indices. Negative indices select from the end. Strings select own properties of non-null, non-array objects; numbers select array elements. No coercion, string/array indexing, dotted-path splitting, prototype traversal, rounding or truncation. An empty path selects the whole source.

Missing keys, invalid traversal and out-of-range indices fail as binding failures. Selecting an already accepted whole absent value is distinct from a missing path. A composite may pass an absent value as an object field or array element unchanged to the receiving Pipe; it must not strip, null-substitute, or JSON-normalize before that Pipe. The receiving Pipe owns validation/transformation of that assembled value. Its resulting payload must satisfy the recursive JSON contract, which excludes nested `undefined`; no additional scan, automatic null substitution or special encoding is added.

## Construction versus execution

For a sequence AST, the framework supplies an initial passthrough stage: the sequence input-schema Pipe processes the input once; a runtime host may retain that processed value, and the initial stage returns it internally. Authored steps follow, and the required final `returns` Binding is processed by the sequence output-schema Pipe only at finalization. This supports string input and boolean final output without running the boolean Pipe on the initial string. An empty-step sequence can explicitly bind its processed input as its final result. There is no authored `initial` field or synthetic named step. A reference AST uses the selected registered Node's own behavior and composition without adding a synthetic sequence or finalizer.

Bindings are evaluated at their runtime boundary, not during AST construction. Producer Pipes are not replayed to read saved processed values. The final output Pipe owns final result transformation/rejection. See [Composition](COMPOSITION.md) for code-authored chains.
