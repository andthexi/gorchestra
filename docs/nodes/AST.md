# Node AST and bindings

**Design status:** Accepted serialized-construction behavior for the future Nodes package; exact runtime schemas and implementation are not delivered. A Node AST is serializable construction data, not executable code. A caller may retain the prepared AST and manage its own records and runtime lifecycle.

## Shape and preparation boundary

A Node AST is a flat discriminated union with `type: "reference"` or `type: "sequence"`. The same union describes a standalone Node and every named value in `definitions`; there is no separate `def` discriminator or import-definition representation.

- A `reference` selects a registered Node using `module`, `export`, and optional authored `version`. Registry supplies its existing behavior, contracts and optional capabilities; these are not duplicated in the AST. In the validated prepared form, `version` is required and identifies the exact returned immutable version, not an unresolved selector. Selector interpretation and exact-identity acquisition follow [Registry and Scope](REGISTRY.md).
- A `sequence` constructs a Node with optional `input` and required `output` JSON Schemas and required `returns` Binding. `steps` is optional; omission means no authored steps. Locally authored sequences compose other Nodes; they do not embed executable callbacks or validators.

`definitions` is optional and belongs only to a root sequence; omission is an empty local definition set while shared globals remain available. Each value is a reference or a sequence, with no additional definition wrapper. Nested sequences cannot declare another definitions map. Definition names are exact nonblank strings. References through step names may name a later root definition; authored definition cycles fail before Registry acquisition. Both local forms override same-named globals. A Registry reference identifies a module/export, not a name in this definitions map; a step's `type` selects a scoped definition name.

Execution input remains separate from the reusable Node AST. A sequence's `input` field is its JSON Schema, not the argument value for an execution.

### Complete prepared form

Successful preparation produces the complete serializable definition used for runs. It pins every retained Registry reference and captures used global definitions in the root sequence's `definitions` under their existing scoped names. This includes globals used by retained local sequences; local declarations still override globals, and nested sequences continue to share the root definition namespace. Unrelated globals are not copied merely because they are available. Preparation must establish the serializable definitions and exact identities needed for that captured form before reporting success; live Nodes, callbacks, Scope objects and compiled validators are not saved in it.

For example, an authored sequence may use the current global `Review` without declaring it locally:

```ts
{
  type: "sequence",
  input: { type: "string" },
  output: { type: "boolean" },
  steps: [{ id: "review", type: "Review", input: { bind: "input" } }],
  returns: { bind: "step", step: "review", channel: "output" },
}
```

If that global resolves to `review-tools`' `Review` at exact version `release-7`, the saved prepared form includes:

```ts
definitions: {
  Review: {
    type: "reference",
    module: "review-tools",
    export: "Review",
    version: "release-7",
  },
}
```

The sequence's steps and Bindings remain unchanged. A restart reconstructs from this saved prepared form and requires the exact `release-7` identity, regardless of the current global `Review` mapping or a selector's later resolution. A missing exact module/export fails restoration rather than selecting a replacement. This is a complete definition snapshot, not executable-code bundling or a guarantee that a backend retains its code. Preparation remains the shared operation for authored and prepared input; it does not introduce a separate loader or authored/accepted mode. Concrete public types for the authored and prepared forms remain implementation work.

### Prepared ASTs at execution boundaries

Execution inputs that require a Node carry its prepared AST, not a live Node, an unresolved authored AST or a bare definition name. The same rule applies to `callChildren` output requests: each request's `node` is a prepared reference or sequence obtained from successful Registry resolution through `node.toAST()`. Every retained reference has its exact version and every required definition is captured. The raw return, processed child request and admission instruction preserve that prepared Node value; processing does not resolve selectors or fill missing definitions. This rule concerns Node-valued fields, not an extra scan of arbitrary JSON payloads.

For example, a prepared child reference can be passed in a Node-requiring input and then selected by authored behavior for a child request:

```ts
// A Node-requiring input field contains prepared AST data.
{ reviewNode: preparedReviewAST, document: 'Draft' }

// Authored child-call output retains that prepared definition.
{
	status: 'callChildren',
	children: [{ id: 'reviewA', node: preparedReviewAST, input: { document: 'Draft' } }],
	continuation: null,
}
```

This is illustrative design syntax assuming the corresponding input and null continuation contracts. `preparedReviewAST` may be `{ type: "reference", module: "review-tools", export: "Review", version: "release-7" }`; an unresolved `"stable"` selector is not accepted as that runtime Node value. `process()` checks the child-request contract but does not call Registry; `next()` reads established values and performs no validation or resolution. The Engine reconstructs the live child from the saved prepared AST within its permitted scope. Concrete prepared-AST types, validation and Engine integration remain implementation/qualification work; preparation does not itself authorize an otherwise out-of-scope Node. Code-authored `.step()` still accepts a live Node at definition construction, not at these execution-payload boundaries.

### Sequence schema validation

Sequence contracts use standard JSON Schema Draft 2020-12. During AST validation, Ajv2020 compiles every sequence's effective contracts, including unused local definitions, checking the schema definitions and establishing reusable data-validation functions before materializing the sequences. A compilation failure invalidates the AST; it is not postponed until execution or replaced with an unconstrained validator. Construction uses the established validators. Runtime boundary validation calls those functions directly, including when the value is `undefined`; no conversion to Valleyed Pipes, special undefined schema type, absence permission flag or substitution with `null` is introduced.

Configure schema compilation with `strict: true`. Unknown keywords and other strict-mode violations fail construction rather than becoming warnings or silently ignored constraints. For example, `{ type: "string", minLenght: 1 }` fails for the misspelled keyword; `{ minLength: 1 }` also fails strict type checking, whereas `{ type: "string", minLength: 1 }` is explicit. Ajv strict mode intentionally accepts a stricter subset of otherwise valid Draft 2020-12 schemas; it does not change the validation result of an admitted schema or globally close object data. See [Ajv strict mode](https://ajv.js.org/strict-mode.html).

Configure `allErrors: true` to collect all validation errors reported by Ajv for one value rather than stopping at the first. For example, `{ document: 42, score: "high" }` against an object contract requiring a string document and numeric score reports both type violations. This does not merge lifecycle phases or continue authored execution after failed input validation. Schema compilation failures invalidate the AST with schema-location diagnostics; ordinary runtime rejection retains the existing safe `validation` Failure and boundary, while unexpected validator exceptions retain the existing safe `execution` Failure. Rejected values and raw Ajv diagnostics are not added to public runtime Failure payloads. See [Ajv allErrors option](https://ajv.js.org/options.html#allerrors).

Register format validators through `ajv-formats` and keep `validateFormats: true`. Supported formats such as email, UUID and date-time impose runtime value constraints; an unknown format fails strict schema compilation rather than being ignored. For example, `{ type: "string", format: "date-time" }` accepts `"2026-12-04T10:00:00Z"` and rejects `"tomorrow"`. Workflow definitions cannot supply executable format callbacks or override registered format behavior. Format implementations require suitability and security qualification for untrusted input; installing the plugin alone does not establish that qualification. The plugin's additional non-standard comparison keywords are not selected by this format-validation decision. See [Ajv format validation](https://ajv.js.org/guide/formats.html) and [ajv-formats](https://github.com/ajv-validator/ajv-formats).

Each contract schema is self-contained: `$ref` targets must resolve within that individual input/output contract, including definitions embedded in its `$defs`. Local recursive schemas are allowed; missing targets or external schema dependencies fail construction. Do not fetch referenced schemas over the network, read files, consult Registry or resolve against schemas previously compiled for another contract. Include reusable schema data inside the contract instead. Schema `$defs` names schema values; Node AST `definitions` names reusable Nodes, and neither namespace supplies the other. A schema `$id` is an identifier, not permission to retrieve a document. See [Ajv reference resolution](https://ajv.js.org/guide/combining-schemas.html#reference-resolution).

For example, an input schema can reuse a local email contract:

```json
{
	"type": "object",
	"$defs": {
		"Reviewer": { "type": "string", "format": "email" }
	},
	"properties": {
		"reviewers": {
			"type": "array",
			"items": { "$ref": "#/$defs/Reviewer" }
		}
	},
	"required": ["reviewers"],
	"additionalProperties": false
}
```

An unresolved `$ref: "#/$defs/Missing"` fails construction. A reference requiring `https://example.com/reviewer.schema.json` as an external schema also fails; it is not fetched or filled from an ambient schema cache.

Runtime validation does not strip additional properties: configure Ajv with `removeAdditional: false`. A schema declaring `additionalProperties: false` rejects unexpected fields rather than deleting them and accepting the remaining object. Omitted or `true` additionalProperties permits extras unchanged, and schema-valued additionalProperties validates them according to standard JSON Schema semantics; do not rewrite every object schema as closed. Bindings provide explicit projection when a caller deliberately passes only selected fields. For example, against `{ type: "object", properties: { document: { type: "string" } }, required: ["document"], additionalProperties: false }`, `{ document: "Draft", reviewMode: "strict" }` fails validation without losing `reviewMode` silently. See [Ajv data-modification behavior](https://ajv.js.org/guide/modifying-data.html#removing-additional-properties).

Enable schema-declared defaults with `useDefaults: true`, not `"empty"`. At supported default locations, Ajv inserts defaults for missing or undefined members; supplied `null`, empty strings and other values are not replaced merely because they are empty. Defaults are applied to detached invocation-local values, and successful preparation/output processing checkpoints retain the resulting defaulted value rather than the original unfilled value. This is an explicit Ajv data-modification behavior, not execution of authoring-Pipe transformations or arbitrary callbacks. Required properties can be satisfied by defaults; for example, `{ type: "object", properties: { score: { type: "number", default: 0 } }, required: ["score"], additionalProperties: false }` accepts `{}` as `{ score: 0 }`.

Ajv defaults do not replace an absent whole root value or invent an absent parent object just because its child has a default. With `strict: true`, defaults in locations Ajv cannot apply, including a schema root, fail compilation during AST validation rather than being silently ignored. Use only locations supported by the selected Ajv2020 implementation; do not add a manual fallback/default engine. Configure `coerceTypes: false`: supplied values of the wrong type are rejected rather than converted. See [Ajv assigning defaults](https://ajv.js.org/guide/modifying-data.html#assigning-defaults).

An omitted sequence `input` uses `{}` as its effective input schema. Preparation still runs and establishes its normal checkpoint; omission does not skip preparation or bypass the existing lifecycle. The unconstrained compiled validator accepts the supplied input unchanged, including whole-value absence. A supplied `input` must be a valid, compilable schema: for example, `{ type: "string" }` rejects `undefined`, while `{}` accepts it. Valid boolean schemas are not omissions: `true` accepts every value and `false` rejects every value. Do not use truthiness to choose the default. The effective default does not require inserting an `input` property into the authored AST.

The schema is retained as serializable construction data; compiled validation functions are live derived values and are not serialized. Schema compilation does not evaluate Bindings or execute authored Nodes. Final output validation uses the compiled output contract only at finalization, not on the initial passthrough value. Code authors supply typed NodeContracts whose schemas are exported at consumption; see [typed contract authoring](AUTHORING.md#typed-contract-authoring-and-runtime-validation). Complete public generic declarations and exporter integration remain unimplemented.

For example, this sequence prepares without imposing an input constraint and returns a validated boolean literal:

```ts
{
  type: "sequence",
  output: { type: "boolean" },
  returns: { bind: "literal", value: true },
}
```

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

`registry.resolve(ast)` takes one detached `structuredClone` snapshot of the caller's serializable AST at entry, then uses that snapshot through all validation, acquisition, construction and result formation. One operation handles authored selectors and already-pinned exact versions; there is no authored/accepted mode, separate loader entrypoint, or implicit persistence or execution. Success yields `{ status: "success", node }`, with a live Node retaining its complete prepared AST, available through `node.toAST()`, not an `{ ast, node }` payload. Invalid AST data, unresolved definitions, schema compilation failures and acquisition/construction exceptions yield `{ status: "failure", error }`, not a thrown error or rejected Promise. The ResolutionError payload remains open. Registry owns this boundary rather than a separate `prepareNode` function; see [AST resolution and retained prepared form](REGISTRY.md#ast-resolution-and-retained-prepared-form).

The preparation stages are:

1. Validate definition shape and authored-reference cycles before Registry access.
2. Resolve/acquire Registry references and create the captured Scope for a sequence; exact returned versions replace selectors in the prepared AST, and used globals are captured as root definitions. A standalone reference acquires its selected export without inventing a sequence wrapper.
3. Validate the full AST, compile every sequence's effective JSON Schema contracts with Ajv2020, validate every declared Registry reference including unused ones and `instanceof Node`, and check all scoped step/type references. An available non-Node export is rejected here, not hidden as missing or filled from another backend. Schema compilation failures prevent later construction.
4. Construct every authored local sequence and the root using its established validators, or provide the acquired Node behavior for a root reference. The returned Node retains the complete prepared AST for `toAST()`. Construction does not execute any Node, process child input or evaluate runtime Bindings.

Invalid data stops later stages. Scope details and Registry precedence/cache are in [Registry and Scope](REGISTRY.md).

An initial sequence passthrough lets the effective input and final output schemas differ: a sequence may accept a string, run a boolean-producing step, then validate a boolean return. The compiled final output validator applies only at return, never to the initial string. With no steps, the required explicit `returns` Binding may select processed input, a literal, or another valid assembly; binding input is one example, not a restriction.

Each stage is also fail-closed: missing modules/exports or a non-Node imported export prevent preparation; registry operational failures stop preparation rather than becoming authored validation or triggering automatic retries. Local declarations override globals, while a missing explicit local override never falls through to the global implementation.

Every AST record is validated against its defined known keys before an object Pipe can strip fields. Unknown fields, including obsolete step fields such as `args`, are rejected with path-aware validation rather than silently discarded. This strict-key rule applies to AST records only; literal payloads and embedded JSON Schema data remain opaque to Binding/AST-key validation.

## Bindings

Binding AST uses `bind`: `input`, `step`, `literal`, `object`, or `array`.

### Live Binding class

`Binding` is an immutable class. Its static methods `Binding.input`, `Binding.step`, `Binding.literal`, `Binding.object` and `Binding.array` each create a new Binding instance. Object fields and array items contain other Binding instances; literal containers remain ordinary JSON data. Construction records selection/assembly instructions without evaluating execution values.

The live instance retains the structured description needed to serialize back to the Binding AST. AST reconstruction creates Binding instances rather than arbitrary input/return callbacks. Code-authored `.step(id, node, inputBinding)` and `.returns(outputPipe, returnBinding)` accept these live instances instead of factories; no callback escape hatch is selected. Bindings evaluate only at the existing preparation/finalization boundaries and read detached, scope-local processed values without producer-validator replay. Exact AST conversion/evaluation method names and generic signatures remain implementation/design details, not additional selected APIs.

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

Preserve precise selected-value types, legal prior-step identifiers, path-selected types and receiving-contract compatibility when implementing the class; do not replace those constraints with caller-asserted arbitrary generics. The Binding class, variants, factory argument forms and existing traversal semantics are settled. Concrete generic declarations and conversion/evaluation method names remain work without reopening that behavior.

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

Missing keys, invalid traversal and out-of-range indices fail as binding failures. Selecting an already accepted whole absent value is distinct from a missing path. A composite passes its selected/assembled value unchanged to the receiving compiled validator; it must not strip, null-substitute or JSON-normalize before that boundary. The effective schema and selected Ajv defaults determine acceptance/defaulting, not execution of an authoring Pipe. NodeContract types exclude nested `undefined`; authors remain responsible for schema fidelity and JSON-compatible data. No additional nested-undefined scan, automatic null substitution or special encoding is added.

## Construction versus execution

For a sequence AST, the framework supplies an initial passthrough stage: its compiled effective input validator checks the input during preparation; a runtime host may retain that established value, and the initial stage returns it internally. Omitted input defaults to the unconstrained `{}` contract, not an omitted preparation phase. Authored steps follow, and the required final `returns` Binding is checked by the compiled sequence output validator only at finalization. This supports string input and boolean final output without validating the initial string against the boolean output contract. An empty-step sequence can explicitly bind its prepared input as its final result. There is no authored `initial` field or synthetic named step. A reference AST uses the selected registered Node's own behavior and composition without adding a synthetic sequence or finalizer.

Bindings are evaluated at their runtime boundary, not during AST construction. Producer validators are not replayed to read saved established values. The compiled final output validator owns final result acceptance/defaulting/rejection. See [Composition](COMPOSITION.md) for code-authored chains.
