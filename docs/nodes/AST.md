# Node AST and bindings

**Status:** Reference/sequence preparation and literal Binding runtime/typing are implemented in `libs/nodes`. The broader Binding design below remains future #89. A Node AST is serializable construction data, not executable code. A caller may retain the prepared AST and manage its own records and runtime lifecycle.

## Shape and preparation boundary

A Node AST is a flat discriminated union with `type: "reference"` or `type: "sequence"`. The same union describes a standalone Node and every named value in `definitions`; there is no separate `def` discriminator or import-definition representation.

- A `reference` selects a registered Node using `module` and `export`, with mutually exclusive optional `selector` or `version` fields. `selector` is a backend-interpreted moving request; `version` always identifies exact immutable code, regardless of its spelling. Omitting both requests the backend's default; supplying both is invalid. Registry supplies behavior, contracts and optional capabilities without duplicating them in the AST. In the prepared form, `version` is required and `selector` is absent. Selector interpretation and exact-identity acquisition follow [Registry and Scope](REGISTRY.md).
- A `sequence` constructs a Node with optional `input` and required `output` JSON Schemas and required `returns` Binding. `steps` is optional; omission means no authored steps. Locally authored sequences compose other Nodes; they do not embed executable callbacks or validators.

`definitions` is optional and belongs only to a root sequence; omission is an empty definition set. There are no ambient globals, built-in global modules or implicit imports in this delivery. Every step's `type` must name an explicitly declared root definition. Each value is a reference or a sequence, with no additional definition wrapper. Nested sequences cannot declare another definitions map. Definition names are exact nonblank strings. References through step names may name a later root definition; authored definition cycles fail before Registry acquisition. A Registry reference identifies a module/export, not a name in this definitions map.

Execution input remains separate from the reusable Node AST. A sequence's `input` field is its JSON Schema, not the argument value for an execution.

### Complete prepared form

Successful preparation produces the complete serializable definition used for runs. It pins every declared Registry reference in the root sequence's `definitions`, including references used by retained local sequences. Nested sequences share that explicit root namespace. Preparation must establish all declared definitions and exact identities before reporting success; live Nodes, callbacks, Scope objects and compiled validators are not saved in it.

For example, an authored sequence explicitly declares `Review`:

```ts
{
  type: "sequence",
  input: { type: "string" },
  output: { type: "string" },
  definitions: {
    Review: {
      type: "reference",
      module: "review-tools",
      export: "Review",
      selector: "stable",
    },
  },
  steps: [{ id: "review", type: "Review", input: { bind: "literal", value: "Draft" } }],
  returns: { bind: "literal", value: "Done" },
}
```

If that reference resolves at exact version `release-7`, the saved prepared form includes:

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

The sequence's steps and literal Bindings remain unchanged. A restart requires the saved exact `release-7` identity regardless of a selector's later resolution. Removing the `Review` declaration makes the sequence invalid; no ambient name or module is substituted. Missing exact code fails restoration. This is a complete definition snapshot, not executable-code bundling or a backend-retention guarantee. Preparation remains one shared operation for authored and prepared input without a loader mode. Source owns the implemented authored/prepared public types.

### Prepared ASTs at execution boundaries

Execution inputs that require a Node carry its prepared AST, not a live Node, an unresolved authored AST or a bare definition name. The same rule applies to `callChildren` output requests: each request's `node` is a prepared reference or sequence obtained as `result.ast` from successful Registry resolution. Every retained reference has its exact version and every required definition is captured. The raw return, processed child request and admission instruction preserve that prepared Node value; processing does not resolve selectors or fill missing definitions. This rule concerns Node-valued fields, not an extra scan of arbitrary JSON payloads.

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

This is illustrative design syntax assuming the corresponding input and null continuation contracts. `preparedReviewAST` may be `{ type: "reference", module: "review-tools", export: "Review", version: "release-7" }`; an unresolved `"stable"` selector is not accepted as that runtime Node value. `process()` checks the child-request contract but does not call Registry; `next()` reads established values and performs no validation or resolution. Asynchronous history compilation reconstructs the live child from its saved initial prepared AST through the host context Registry; the Engine remains responsible for permitted scope. Prepared-AST types and validation are implemented; Engine integration remains unimplemented; preparation does not itself authorize an otherwise out-of-scope Node. Code-authored `.step()` still accepts a live Node at definition construction, not at these execution-payload boundaries.

### Sequence schema validation

Sequence contracts use standard JSON Schema Draft 2020-12. During AST validation, Ajv2020 compiles every sequence's supplied input and required output contracts, including unused local definitions, checking the schema definitions and establishing reusable data-validation functions before materializing the sequences. A compilation failure invalidates the AST; it is not postponed until execution or replaced with an unconstrained validator. Construction uses the established validators. Runtime boundary validation calls those functions directly, including when the value is `undefined`; no conversion to Valleyed Pipes, special undefined schema type, absence permission flag or substitution with `null` is introduced.

Configure schema compilation with `strict: true`. Unknown keywords and other strict-mode violations fail construction rather than becoming warnings or silently ignored constraints. For example, `{ type: "string", minLenght: 1 }` fails for the misspelled keyword; `{ minLength: 1 }` also fails strict type checking, whereas `{ type: "string", minLength: 1 }` is explicit. Ajv strict mode intentionally accepts a stricter subset of otherwise valid Draft 2020-12 schemas; it does not change the validation result of an admitted schema or globally close object data. See [Ajv strict mode](https://ajv.js.org/strict-mode.html).

Configure `allErrors: true` to collect all validation errors reported by Ajv for one value rather than stopping at the first. For example, `{ document: 42, score: "high" }` against an object contract requiring a string document and numeric score reports both type violations. This does not merge lifecycle phases or continue authored execution after failed input validation. Schema compilation failures invalidate the AST with schema-location diagnostics; ordinary runtime rejection retains the existing safe `validation` Failure and boundary, while unexpected validator exceptions retain the existing safe `execution` Failure. Rejected values and raw Ajv diagnostics are not added to public runtime Failure payloads. See [Ajv allErrors option](https://ajv.js.org/options.html#allerrors).

Register format validators through `ajv-formats` and keep `validateFormats: true`. Supported formats such as email, UUID and date-time impose runtime value constraints; an unknown format fails strict schema compilation rather than being ignored. For example, `{ type: "string", format: "date-time" }` accepts `"2026-12-04T10:00:00Z"` and rejects `"tomorrow"`. Workflow definitions cannot supply executable format callbacks or override registered format behavior. Format implementations require suitability and security qualification for untrusted input; installing the plugin alone does not establish that qualification. The plugin's additional non-standard comparison keywords are not selected by this format-validation decision. See [Ajv format validation](https://ajv.js.org/guide/formats.html) and [ajv-formats](https://github.com/ajv-validator/ajv-formats).

Each contract schema is self-contained: references target actual schema locations within that individual input/output contract, including the root, `$defs`, `properties`, and other supported schema-bearing keywords. Annotation/default data and schema containers are not eligible targets: `#/$defs/Reviewer` is eligible, while `#/examples/0`, `#/properties/reviewer/default`, and `#/$defs` fail before native acquisition. Eligible targets retain native URI/JSON-pointer semantics, anchors, embedded resource IDs and local recursion; `$schema` declares the dialect rather than an executable dependency. See the [reference-target decision](adr/2026-12-05-1932-contract-schema-reference-targets.md). Local recursive schemas are allowed; missing targets or external schema dependencies fail construction. Do not fetch referenced schemas over the network, read files, consult Registry or resolve against schemas previously compiled for another contract. Include reusable schema data inside the contract instead. Schema `$defs` names schema values; Node AST `definitions` names reusable Nodes, and neither namespace supplies the other. A schema `$id` is an identifier, not permission to retrieve a document. See [Ajv reference resolution](https://ajv.js.org/guide/combining-schemas.html#reference-resolution).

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

An omitted sequence `input` declares no input contract. Preparation still establishes absent-value success, without an input validator; an admission payload or enclosing step input Binding is forbidden. A supplied input must be a valid compilable schema and requires a nonundefined admission payload or one enclosing Binding, including `{}` and `true` schemas whose validators accept absence. Valid boolean schemas remain supplied contracts: `true` accepts every present value and `false` rejects every value during preparation. Explicit undefined is invalid, and null is supplied data. Presence qualification does not run a payload validator or insert an AST property.

The schema is retained as serializable construction data; compiled validation functions are live derived values and are not serialized. Schema compilation does not evaluate Bindings or execute authored Nodes. Final output validation uses the compiled output contract only at finalization, not on the initial passthrough value. Code authors supply typed NodeContracts whose schemas are exported at consumption; see [typed contract authoring](AUTHORING.md#typed-contract-authoring-and-runtime-validation). The literal-only public types and Valleyed exporter integration are implemented; source owns exact declarations.

For example, this no-input sequence establishes absent preparation and returns a validated boolean literal:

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

The following **future #89 Binding example** assumes registered Review accepts a string and returns a boolean. It combines a Registry reference and a self-defined sequence in one captured Scope; its nonliteral Binding variants reject in the current implementation:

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

Every step is flat: `{ id, type, input? }`. `type` names a definition in the completed Scope. Input is required for a child with an input contract and forbidden for a no-input child; Registry qualifies every root/local step, including unused definitions, against the actual imported Node or compiled local sequence capability. Omission creates no Binding or implicit forwarding. Current Bindings are literal; future #89 selection/assembly is scoped to the containing sequence. Step order is array order, not a graph inferred from bindings. Duplicate local step IDs fail full validation, and `.step` independently throws on duplicate direct construction.

`registry.resolve(ast)` takes one detached `structuredClone` snapshot of the caller's serializable AST at entry, then uses that snapshot through all validation, acquisition, construction and result formation. One operation handles authored selectors and already-pinned exact versions; there is no authored/accepted mode, separate loader entrypoint, or implicit persistence or execution. Success yields `{ status: "success", node, ast }`, pairing the executable Node with its detached complete prepared AST. Nodes have no `toAST()` method or resolution-specific identity requirement. Invalid AST data, unresolved definitions, schema compilation failures and acquisition/construction exceptions yield `{ status: "failure", error }`, not a thrown error or rejected Promise. ResolutionError is `{ code: "validation", pipeError: PipeError } | { code: "resolution", message: string }`, retaining native Valleyed paths/messages for validation without a separate Registry path format. Invalid AST/schema and unavailable or non-Node definitions/exports are validation; backend failures, exact-version mismatches and unexpected acquisition/construction exceptions are resolution. Forward explicit backend error strings unchanged, with the host backend responsible for safe public messages; unexpected acquisition/construction exceptions use `Node resolution failed` without raw exception details. Registry owns this boundary rather than a separate `prepareNode` function; see [AST resolution and retained prepared form](REGISTRY.md#ast-resolution-and-retained-prepared-form).

The preparation stages are:

1. Validate definition shape and authored-reference cycles before Registry access.
2. Resolve/acquire explicitly declared Registry references and create the captured Scope for a sequence; exact returned versions replace selectors in the prepared AST. A standalone reference acquires its selected export without inventing a sequence wrapper.
3. Validate the full AST, compile every supplied sequence input and required output JSON Schema contract with Ajv2020, validate every declared Registry reference including unused ones and `instanceof Node`, and check all scoped step/type references and required/forbidden Binding presence against actual definitions. An available non-Node export is rejected here, not hidden as missing or filled from another backend. Schema compilation failures prevent later construction.
4. Construct every authored local sequence and the root using its established validators, or provide the acquired Node behavior for a root reference. Return the executable Node together with the complete prepared AST as the success result's `node` and `ast` fields. Construction does not execute any Node, process child input or evaluate runtime Bindings.

Invalid data stops later stages. Scope details and Registry precedence/cache are in [Registry and Scope](REGISTRY.md).

An initial sequence passthrough lets the effective input and final output schemas differ: a sequence may accept a string, run a boolean-producing step, then validate a boolean return. The compiled final output validator applies only at return, never to the initial string. With no steps, the required explicit `returns` Binding supplies a literal final value today. Selecting processed input or another assembly is future #89, not a default initial return.

Each stage is also fail-closed: missing modules/exports or a non-Node imported export prevent preparation; registry operational failures stop preparation rather than becoming authored validation or triggering automatic retries. Every step name requires an explicit root definition; missing or invalid definitions have no ambient fallback.

Every AST record is validated against its defined known keys before an object Pipe can strip fields. Unknown fields, including obsolete step fields such as `args`, are rejected with path-aware validation rather than silently discarded. This strict-key rule applies to AST records only; literal payloads and embedded JSON Schema data remain opaque to Binding/AST-key validation.

## Bindings

Binding AST uses `bind`: `input`, `step`, `literal`, `object`, or `array`.

### Live Binding class

Only `Binding.literal(value)` is implemented. The other factories, path selection and composite examples in this section describe accepted future #89 behavior; their AST variants reject today.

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

Preserve precise selected-value types, legal prior-step identifiers, path-selected types and receiving-contract compatibility when implementing the class; do not replace those constraints with caller-asserted arbitrary generics. The Binding class, variants, factory argument forms and existing traversal semantics are settled. Literal typing, reconstruction and evaluation are implemented. Full selection/composite generic declarations remain #89 work without reopening accepted behavior.

### Generic resolution boundary

A Binding's generic describes its retained instruction, not a caller-asserted result type. Static constructors preserve literal step IDs, channels, paths and composite descriptions. The consuming `.step()` or `.returns()` supplies the owning composition's input type and declaration-visible prior-step map to resolve the selected/assembled value type and check receiving-contract compatibility. Object/array Bindings resolve their members recursively; they carry no stored execution context. `Binding<Description>` and `BindingValue<Description, Input, Steps>` illustrate this type-level separation, not finalized exported declarations or implemented APIs.

`Binding.literal(value)` infers a value type constrained by Nodes' recursive `JSONValue`, preserving primitive and nested literal precision and array tuple positions without `as const`. For example, `Binding.literal('Draft')` retains value type `"Draft"`, not string, and `Binding.literal({ document: 'Draft', flags: [true, false] })` retains the document literal and both flag positions. An already-widened argument retains its supplied type; for `text: string`, `Binding.literal(text)` retains string. The argument itself supplies this type without a composition input or step map; consumption checks that value type against the receiving contract without widening the contract. Reject typed non-JSON values, including nested undefined, functions and bigint; the constraint is not proof that arbitrary runtime values serialize faithfully, and adds no independent encoding/scan gate. String patterns and other schema refinements still require runtime validation. The literal remains opaque JSON, not recursively interpreted Binding instructions. Literal generic declarations are implemented; full selection/composite Binding qualification belongs to [sub-issue #89](https://github.com/andthexi/gorchestra/issues/89).

Accept readonly JSON-compatible literal containers, including readonly tuples. For receiving-contract compatibility, recursively remove readonly container modifiers while preserving literals, tuple positions and existing optional properties. This describes detached runtime values, not permission to mutate caller-owned data or the retained Binding definition. For example, `Binding.literal({ document: 'Draft', flags: [true, false] } as const)` can satisfy `{ document: string; flags: boolean[] }` without widening the document literal or losing flag positions. The exact recursive JSON constraint and type-level mechanics must support both mutable and readonly inputs; their literal implementation is covered by ordinary typing and runtime tests, without falling back to a broad JSON type.

A path through a union must be legal for every variant at every traversal segment; selecting a field available in only some variants is a type error, not an inferred successful-variant-only value. For example:

```ts
type ReviewOutput = { status: 'approved'; ticket: string } | { status: 'rejected'; reason: string }

Binding.step('review', 'output', ['status'])
Binding.step('review', 'output', ['ticket'])
```

When consumed in a composition whose review output is `ReviewOutput`, the first selection resolves to `"approved" | "rejected"`; the second is rejected because the rejected variant has no ticket. Selecting the whole output remains valid; an authored Node can narrow the discriminator and handle both cases. These are design examples, not compiler-tested declarations; runtime traversal checks are still required.

Object path segments must select required properties in every variant. Reject paths selecting or traversing an optional property: an accepted value may omit it, and missing-path traversal fails rather than returning `undefined`. Selecting the whole object remains legal, preserving its optional fields for receiving-contract compatibility. A schema default does not establish a stronger property-presence type than the authoring contract's inferred `T`.

For example, `Binding.step('review', 'output', ['ticket'])` is rejected when the output type is `{ approved: boolean; ticket?: string }`. With `{ approved: boolean; ticket: string | null }`, the same selection is valid and resolves to `string | null`; a receiving contract must accept both. Further traversal through that nullable value is invalid on the null variant.

For fixed required tuples, literal integer indices resolve the exact element type and known out-of-range indices are rejected. Negative indices count from the end under the same rule. For ordinary arrays, integer indices resolve the element type; runtime bounds checks remain authoritative because the type does not establish length. Missing elements cause traversal failure, not a successful `undefined` value. For an input `[string, boolean]`, `Binding.input([0])` resolves to string, `Binding.input([-1])` to boolean and `Binding.input([2])` is rejected at consumption. For `{ approved: boolean }[]`, `Binding.input([-1, 'approved'])` resolves to boolean but fails at runtime for an empty array. Optional/rest tuples still need design/qualification.

`Binding.array()` preserves an inline list's tuple shape without requiring `as const`, resolving each position independently. For example, `Binding.array([Binding.input(['document']), Binding.step('review', 'output', ['approved'])])` resolves to `[string, boolean]` when document is string and approved is boolean, not `(string | boolean)[]`. The result can satisfy a matching tuple contract or a compatible ordinary array contract. An already-widened Binding array retains array inference; do not invent positions or length lost from its supplied type. `Binding.object()` preserves exact supplied field names and resolves each member independently. These inference requirements do not change runtime selection/assembly or finalize generic declarations.

Typed composition requires a known path tuple, preserving its length and traversal order. Inline paths retain that shape without `as const`; an already-widened `string[]` or `(string | number)[]` path is rejected at consumption, not inferred as `any` or typed from the receiving contract. For example, `Binding.input(['document', 'title'])` retains its path, while `const path = ['document', 'title']; Binding.input(path)` loses that tuple information. Declaring the variable with `as const` preserves it for precise checking. Serialized AST paths still use runtime validation; this is a code-authored inference constraint.

Individual path segments may be finite unions of string literals or integer literals, provided every alternative is legal against every source variant and the remaining path. Resolve to the union of all possible selected value types; receiving-contract compatibility must hold for that entire union. For `{ title: string; approved: boolean }` and `key: 'title' | 'approved'`, `Binding.input([key])` resolves to `string | boolean`. Including `'missing'` rejects the selection. Broad `string`/`number` segments are rejected even in known-length path tuples; numeric literals must be integers, and negative indices retain their established meaning. No incompatible alternative may disappear during type resolution.

In the future #89 Binding design, a Sequence with string input can pass its processed input to Review accepting `{ document: string }` and returning boolean:

```ts
Node.sequence({ input: stringPipe, output: booleanPipe, returns: Binding.literal(true) })
	.step('initialWork', DocumentNode, Binding.input())
	.step('review', ReviewNode, Binding.object({ document: Binding.input() }))
	.returns(booleanPipe, Binding.step('review', 'output'))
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

Code and AST sequences share nonpublic construction and framework initial passthrough semantics. A supplied input validator checks the present input during preparation; omission establishes absent success with no input validator. The framework returns only that established value internally and never runs authored behavior or resumes. Explicit authored steps follow; the required literal `returns` Binding and independent sequence output validator apply only at finalization. Empty sequences are complete and valid. There is no authored `run`/`initial` field, implicit initialWork step or inherited initial-output finalizer. A reference AST retains the selected registered Node's identity, behavior and composition without wrapping it in another sequence.

Bindings are evaluated at their runtime boundary, not during AST construction. Producer validators are not replayed to read saved established values. The compiled final output validator owns final result acceptance/defaulting/rejection. See [Composition](COMPOSITION.md) for code-authored chains.
