# Node AST and bindings

**Status:** Reference/sequence preparation, factory-only code composition, the open value/accumulator Binding hierarchy and all five built-in Binding AST forms are implemented in `libs/nodes`. Public inference and runtime integration are qualified by package tests; source owns exact declarations. A Node AST is serializable construction data, not executable code. Production Engine integration and nested-absence encoding remain separate deferrals.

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

The schema is retained as serializable construction data; compiled validation functions are live derived values and are not serialized. Schema compilation does not evaluate Bindings or execute authored Nodes. Final output validation uses the compiled output contract only at finalization, not on the initial passthrough value. Code authors supply typed NodeContracts whose schemas are exported at consumption; see [typed contract authoring](AUTHORING.md#typed-contract-authoring-and-runtime-validation). Public types and Valleyed exporter integration are implemented; source owns exact declarations.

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

The following AST example assumes registered Review accepts a string and returns a boolean. It combines a Registry reference and a self-defined sequence in one captured Scope using supported input/step Binding forms:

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

These are illustrative AST values, not standalone executed SDK programs; package integration tests exercise the same preparation/evaluation boundaries. The root passes input explicitly to ReviewedDocument, whose bindings read only its own processed input and step results. The parent receives only its public boolean result.

Every step is flat: `{ id, type, input? }`. `type` names a definition in the completed Scope. Input is required for a child with an input contract and forbidden for a no-input child; Registry qualifies every root/local step, including unused definitions, against the actual imported Node or compiled local sequence capability. Omission creates no Binding or implicit forwarding. Selection/assembly is scoped to the containing sequence, including every recursive composite member. Step order is array order, not a graph inferred from bindings. Duplicate local step IDs fail full validation, and `.step` independently throws on duplicate direct construction.

`registry.resolve(ast)` takes one detached `structuredClone` snapshot of the caller's serializable AST at entry, then uses that snapshot through all validation, acquisition, construction and result formation. One operation handles authored selectors and already-pinned exact versions; there is no authored/accepted mode, separate loader entrypoint, or implicit persistence or execution. Success yields `{ status: "success", node, ast }`, pairing the executable Node with its detached complete prepared AST. Nodes have no `toAST()` method or resolution-specific identity requirement. Invalid AST data, unresolved definitions, schema compilation failures and acquisition/construction exceptions yield `{ status: "failure", error }`, not a thrown error or rejected Promise. ResolutionError is `{ code: "validation", pipeError: PipeError } | { code: "resolution", message: string }`, retaining native Valleyed paths/messages for validation without a separate Registry path format. Invalid AST/schema and unavailable or non-Node definitions/exports are validation; backend failures, exact-version mismatches and unexpected acquisition/construction exceptions are resolution. Forward explicit backend error strings unchanged, with the host backend responsible for safe public messages; unexpected acquisition/construction exceptions use `Node resolution failed` without raw exception details. Registry owns this boundary rather than a separate `prepareNode` function; see [AST resolution and retained prepared form](REGISTRY.md#ast-resolution-and-retained-prepared-form).

The preparation stages are:

1. Validate definition shape and authored-reference cycles before Registry access.
2. Resolve/acquire explicitly declared Registry references and create the captured Scope for a sequence; exact returned versions replace selectors in the prepared AST. A standalone reference acquires its selected export without inventing a sequence wrapper.
3. Validate the full AST, compile every supplied sequence input and required output JSON Schema contract with Ajv2020, validate every declared Registry reference including unused ones and `instanceof Node`, and check all scoped step/type references and required/forbidden Binding presence against actual definitions. Qualify input/step selections and recursive composite members at every root/local/unused declaration against declared input, preceding local IDs and actual channels. An available non-Node export is rejected here, not hidden as missing or filled from another backend. Schema compilation failures prevent later construction.
4. Construct every authored local sequence and the root using its established validators, or provide the acquired Node behavior for a root reference. Return the executable Node together with the complete prepared AST as the success result's `node` and `ast` fields. Construction does not execute any Node, process child input or evaluate runtime Bindings.

Invalid data stops later stages. Scope details and Registry precedence/cache are in [Registry and Scope](REGISTRY.md).

An initial sequence passthrough lets the effective input and final output schemas differ: a sequence may accept a string, run a boolean-producing step, then validate a boolean return. The compiled final output validator applies only at return, never to the initial string. With no steps, the required explicit `returns` Binding supplies the final value, including processed input, a literal or an assembly. There is no default initial return.

Each stage is also fail-closed: missing modules/exports or a non-Node imported export prevent preparation; registry operational failures stop preparation rather than becoming authored validation or triggering automatic retries. Every step name requires an explicit root definition; missing or invalid definitions have no ambient fallback.

Every AST record is validated against its defined known keys before an object Pipe can strip fields. Unknown fields, including obsolete step fields such as `args`, are rejected with path-aware validation rather than silently discarded. This strict-key rule applies to AST records only; literal payloads and embedded JSON Schema data remain opaque to Binding/AST-key validation.

## Bindings

Binding AST uses `bind`: `input`, `step`, `literal`, `object`, or `array`.

### Live Binding class

The implementation uses an open abstract `Binding<Value, Accumulator>` base with synchronous `getValue(accumulator): Value`. The accumulator parameter is deeply readonly in types. `LiteralBinding`, `InputBinding`, `StepBinding`, `ObjectBinding` and `ArrayBinding` extend that base; live generics describe returned values and required accumulator types, not `{ bind: "literal", value: T }` or other serialized instructions. Ordinary TypeScript tests and strict emitted consumers qualify value precision and contravariant accumulator compatibility; source owns exact declarations.

`LiteralBinding` stores copied definition-owned data in a private instance field, not a WeakMap. Its `getValue()` needs no accumulator and returns a detached value. `Binding.literal(value)` remains a context-independent construction method; the scoped factory also offers `literal(value)`. Neither construction nor reading a literal interprets Binding-like keys in its JSON data.

Consumers may extend Binding and implement compatible `getValue()` methods, including calculations. Custom methods must be synchronous, side-effect-free and repeat-safe for the same accumulator and retained definition data. External effects belong in authored Nodes. This is a trusted-code contract, not a sandbox or an exactly-once guarantee.

Code-authored composition consistently uses synchronous definition-time factories for initial `returns`, supplied `.step(id, node, inputFactory)` arguments and `.returns(outputContract, returnFactory)`. The factory receives a typed Binding factory, not execution values, and returns a Binding instance. Direct Binding arguments are invalid. No-input children omit the input factory entirely. Factory exceptions propagate during construction; non-Binding or Promise results reject construction without changing the source Sequence.

The scoped factory has `input(path?)`, `step(stepId, channel, path?)`, `literal(value)`, `object(fields)` and `array(items)`. No-input Sequence factories expose no `input` method. Initial returns have no prior steps; step inputs see preceding local steps, and returns see steps available at their declaration. The [composition contract](COMPOSITION.md#approved-binding-factory-design) owns these authoring boundaries.

Serialized ASTs retain only the five built-in forms. Built-in AST reconstruction creates live instances internally without calling consumer factories or evaluating execution values. Custom Bindings require no serialization method: code-authored Sequences restore through one exact Registry reference to their complete exported Node, not automatic expansion of their internals. Custom variants are not accepted in serialized sequence ASTs.

| Scoped factory call                     | Binding AST                                                                       |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| `b.input()`                             | `{ bind: "input" }`                                                               |
| `b.step("review", "output")`            | `{ bind: "step", step: "review", channel: "output" }`                             |
| `b.literal("Draft")`                    | `{ bind: "literal", value: "Draft" }`                                             |
| `b.object({ document: b.input() })`     | `{ bind: "object", fields: { document: { bind: "input" } } }`                     |
| `b.array([b.input(), b.literal(null)])` | `{ bind: "array", items: [{ bind: "input" }, { bind: "literal", value: null }] }` |

Only input/step accept paths. Step channel is explicit, with no default, and must be a key of that step's summary. Object fields and array items contain Bindings, including custom subclasses in code definitions; literal containers remain opaque JSON. These pairs describe supported factory/AST forms, not a live-instance serialization API; Bindings have no automatic AST conversion method.

### Generic resolution boundary

The scoped factory knows the owning Sequence's input capability and declaration-visible step summaries. It infers each Binding's returned value from those types, independently of the receiving NodeContract. Composition checks compatibility without widening the receiver or accepting arbitrary caller-asserted selected types. Live instances carry value/accumulator types but no execution data.

The accumulator has `steps` and, only with declared Sequence input, `input`. Step IDs come from `keyof Accumulator['steps']`; channels come from `keyof Accumulator['steps'][Id]`. A no-input step has `{ output: T }`, not `{ input: undefined, output: T }`. Input-present steps have both keys. These capability checks are distinct from traversal within a selected payload.

Literal construction preserves exact primitive/nested literals and inline tuple positions without `as const`; widened arguments retain their supplied types. Accept readonly JSON containers and recursively mutable receiving shapes without losing optional fields or literal precision. Reject typed non-JSON values, including explicit nested undefined, functions and bigint. These inference behaviors are preserved and checked in the current class/factory declarations. Schema refinements remain runtime validation, not a stronger inferred type.

Path rules distinguish a valid typed selection from guaranteed runtime presence:

| Source type and path                                                  | Selected type or rejection                               |
| --------------------------------------------------------------------- | -------------------------------------------------------- |
| `{ review?: boolean }`, `['review']`                                  | `boolean` when present; missing key fails                |
| `{ review: { approved: boolean } \| null }`, `['review', 'approved']` | Type error: null cannot support further traversal        |
| `[string, boolean]`, `[2]`                                            | Type error: position is outside the fixed tuple          |
| `[string, boolean?]`, `[1]`                                           | `boolean` when present; missing element fails            |
| `[string, ...boolean[]]`, `[1]`                                       | `boolean` when present; empty rest fails                 |
| `[string, boolean?]` or `[string, ...boolean[]]`, `[-1]`              | `string \| boolean`                                      |
| `Record<string, boolean>`, `[key]` for `key: string`                  | `boolean` when own key exists; missing key fails         |
| `boolean[]`, `[index]` for `index: number`                            | `boolean` when integer index exists; invalid index fails |

Declared union variants must all support each path segment; incompatible variants cannot disappear from inference. A key absent from one variant is rejected. Optional-property absence permits runtime failure, but present declared null or other incompatible variants do not permit further traversal. Whole-object selection preserves optional fields; whole nullable selection preserves null. Schema defaults do not imply stronger presence.

Negative indices count from the end and infer all possible present element types across a tuple's permitted lengths. Dynamic numeric indices are supported for ordinary arrays with integer/bounds checks; tuples retain precise literal-index rules. Dictionary string index signatures admit dynamic keys, while fixed objects/finite records require valid known keys. Finite-union segments must all be valid, with the complete selected union checked against the receiver.

Paths must retain known tuple length/order. Inline paths preserve that shape without `as const`; widened `string[]` or `(string | number)[]` paths are rejected rather than inferred as any. Supporting dynamic individual dictionary/array segments does not make arbitrary-length widened paths safe.

`b.object(fields)` preserves exact supplied keys and resolves each member independently. `b.array(items)` preserves inline tuple positions without `as const`; already-widened member arrays remain arrays. For example, `b.array([b.input(['document']), b.step('review', 'output', ['approved'])])` returns `[string, boolean]` when those selected types are string and boolean. No receiver-driven inference or invented positions/length is permitted.

### Selection and traversal

- `input` reads this chain's saved processed initial input.
- `step` requires an exact local step ID and `channel: "input" | "output"`; it reads the saved processed value after that step succeeds.
- `literal` carries an opaque literal value.
- `object` has `fields`, each a Binding; `array` has `items`, each a Binding. Composite instructions recursively assemble values and have no `path`. Literal containers remain ordinary data, not nested Binding instructions.
- Only input and step bindings accept optional `path`, an array of exact string keys or integer array indices. Negative indices select from the end. Strings select own properties of non-null, non-array objects; numbers select array elements. No coercion, string/array indexing, dotted-path splitting, prototype traversal, rounding or truncation. An empty path selects the whole source.

Missing keys, invalid traversal and out-of-range indices fail as binding failures; they never successfully produce undefined. No-input Sequences have no input selection and no-input steps have no input channel. Whole-value undefined returned by built-in or custom Bindings is likewise a binding Failure before receiving validation; null remains ordinary data.

Evaluation receives a deeply readonly-typed, detached accumulator snapshot restricted to the Binding's declaration-visible local steps. The returned value is detached before receiving validation so defaults cannot mutate saved producer values or custom retained data. These copies are isolation, not normalization: composites do not strip, shift, null-substitute or encode members. Authors remain responsible for typed JSON compatibility; the deferred [nested-absence issue #86](https://github.com/andthexi/gorchestra/issues/86) is not resolved by a new scan or encoding policy.

Exceptions from built-in or custom `getValue()` become safe `binding` Failures without source data or custom exception text. An input Binding failure stops before the target Node runs; a final Binding failure prevents Sequence success. Successfully evaluated data rejected by the receiving schema remains a `validation` Failure. Promise results are unsupported and never implicitly awaited. Saved checkpoints avoid reevaluation; a lost checkpoint may require repeat-safe evaluation again.

## Construction versus execution

Code and AST sequences share nonpublic construction and framework initial passthrough semantics. A supplied input validator checks the present input during preparation; omission establishes absent success with no input validator. The framework returns only that established value internally and never runs authored behavior or resumes. Explicit authored steps follow; the required `returns` Binding and independent sequence output validator apply only at finalization. Empty sequences are complete and valid. There is no authored `run`/`initial` field, implicit initialWork step or inherited initial-output finalizer. A reference AST retains the selected registered Node's identity, behavior and composition without wrapping it in another sequence.

Bindings are evaluated at their runtime boundary, not during AST construction. Producer validators are not replayed to read saved established values. The compiled final output validator owns final result acceptance/defaulting/rejection. See [Composition](COMPOSITION.md) for code-authored chains.
