# @gorchestra/nodes

Private ESM package for authoring reusable Node definitions. The implementation provides immutable factory-only composition, open custom Bindings and five built-in forms, per-contract JSON Schema Draft 2020-12 validators, complete reference/sequence Registry preparation, and ordered/nested InvocationHistory execution with JSON checkpoints, wait/resume lineage, separate finalizers and read-only progression. Child families and fixed limits are supported; Engine, persistence, worker scheduling and authoritative freshness are not.

```ts
import { v } from 'valleyed'
import { Node } from '@gorchestra/nodes'

const Document = Node.from({
	input: v.string(),
	output: v.string(),
	run: (_context, invocation) => ({
		status: 'success',
		value: `Release note: ${invocation.input}`,
	}),
})
```

Construction exports each contract with Valleyed and compiles it immediately with Ajv2020; authoring Pipes are not payload processors. `Binding<Value, Accumulator>` describes returned values and required readonly accumulator types, not serialized instructions. `LiteralBinding` owns copied data in a private instance field; `Binding.literal(value)` and scoped `b.literal(value)` preserve literal/tuple precision and recursively mutable receiving compatibility. `literal.getValue()` returns a detached value without an accumulator. Input, step, object and array Bindings select/assemble local values. Typed child requests carry complete `PreparedNodeAST` data and optional raw JSON input; processing preserves definitions/input and adds parent-path-plus-ID lineage.

## Source ownership

The package root is the sole public import surface. Internal feature entries connect `binding/` value production, `node/` construction and callback types, `contracts/` schema compilation/reference policy, `ast/` serialized validation, `registry/` acquisition/preparation/captured Scope, `history/` checkpoint execution/progression and the small `json/` foundation. Tests live with those owners; schema-policy integrations still exercise real Registry boundaries. Executable README fixtures are `src/history/readme.integration.test.ts` and `src/binding/readme.integration.test.ts`.

## Immutable construction

```ts
import { v } from 'valleyed'
import { Binding, Node, type DeepReadonly } from '@gorchestra/nodes'

function bindingExample() {
	const Document = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_context, invocation) => ({ status: 'success', value: `Release note: ${invocation.input}` }),
	})
	const Review = Node.from({
		input: v.object({ document: v.string() }),
		output: v.object({ approved: v.boolean() }),
		run: (_context, invocation) => ({
			status: 'success',
			value: { approved: invocation.input.document === 'Release note: Draft' },
		}),
	})
	const literal = Binding.literal(false)
	const Base = Node.sequence({ input: v.string(), output: v.boolean(), returns: () => literal })
	const Pipeline = Base.step('initialWork', Document, (b) => b.input())
		.step('review', Review, (b) => b.object({ document: b.step('initialWork', 'output') }))
		.returns(v.boolean(), (b) => b.step('review', 'output', ['approved']))
	const TextResult = Pipeline.returns(v.string(), (b) => b.literal('done'))
	class DocumentLength extends Binding<number, { input: string }> {
		override getValue(accumulator: DeepReadonly<{ input: string }>): number {
			return accumulator.input.length
		}
	}
	const Report = Pipeline.returns(
		v.object({ approved: v.boolean(), documents: v.array(v.string()), length: v.number() }),
		(b) =>
			b.object({
				approved: b.step('review', 'output', ['approved']),
				documents: b.array([b.input(), b.step('initialWork', 'output')]),
				length: new DocumentLength(),
			}),
	)
	const Ready = Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const NoInput = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(false) })
		.step('ready', Ready)
		.returns(v.boolean(), (b) => b.step('ready', 'output'))
	return { Base, Pipeline, TextResult, Report, NoInput }
}

const { Base, Pipeline, TextResult, Report, NoInput } = bindingExample()
```

`Node.sequence({ input?, output, returns })` immediately returns a complete reusable Sequence, including when empty. It has no authored `run`: its framework initial checkpoint establishes its own input independently of the final output. Only Sequences expose immutable `.step()` and `.returns()`; `Node.from` defines authored behavior and exposes neither. Appending work retains input/output/return; replacing the return retains input/steps and replaces output/return. Prior instances stay unchanged, and all required work precedes finalization. Every Sequence has an explicit Binding finalizer; standalone authored Nodes have none. Sequence constructors and retained composition are not public APIs, and Sequence values remain genuine Nodes usable through Registry and nested steps.

Step IDs are exact nonblank strings, unique within each local sequence; nested sequences have independent IDs. Initial returns, supplied step inputs and return overrides are synchronous definition-time factories. Factories receive construction capabilities, never runtime values. Exceptions propagate; non-Binding, missing `getValue` and Promise results reject construction without changing the source. Input-present children require a factory; no-input children omit it. No-input Sequence factories have no `input` method, and no-input step summaries have no input channel. Receiving contracts cannot widen from a Binding. Construction does not evaluate Bindings, payload validators or callbacks. Input omission declares no input, not an unconstrained schema; supplied undefined is invalid and null is data.

Public error types/schemas accumulate children while original callback capabilities remain unchanged. Aggregate schemas are inert alternatives, not a second error validator. Construction retains exact local stage and selectable payload types privately; no public composition getter is provided. `InvocationRecord<typeof Pipeline>` constrains stage IDs, nested scope tuples and same-stage resume capability to the actual definition tree; only definitions with a finalizer admit final starts, and finalizers never resume. Widened IDs remain widened. The default `InvocationRecord` remains a broad restored-history envelope, and runtime guards still validate authoritative addresses, capabilities and lineage. InvocationHistory executes one admitted stage per handle, preserving original callback/input/output/error contracts even when the public final contract differs.

This factory example is TypeScript-checked, byte-bound and executed through public Node/Registry/History JSON checkpoints by `src/binding/readme.integration.test.ts`. `Pipeline` turns string input into Review object input and a boolean public result; `Report` adds array assembly and a repeat-safe custom calculation. Base and return overrides remain independent. The deterministic backend restores complete Node exports; it is not a production loader or DB.

Factories infer values from declared input and preceding local step summaries, never the receiver. `input(path?)` and `step(id, channel, path?)` accept exact string/integer path tuples; channels are explicit. Object/array factories accept compatible live Binding members, including custom subclasses. Inline arrays infer tuples; widened arrays stay arrays. Built-in constructors are private. Prebuilt literals remain reusable through `() => literal`; direct Binding arguments are invalid.

Only own object string keys and integer array indices are traversed; negative indices count from the end. Optional keys/tuple positions can fail runtime presence; declared union variants must all support the remaining path, so nullable intermediates block traversal. Dictionaries permit dynamic string keys and ordinary arrays dynamic numbers; fixed/optional/rest tuples retain precise positions and possible negative-index unions. Widened arbitrary-length paths reject. Schema defaults do not strengthen declared types. See [Binding inference and traversal](../../docs/nodes/AST.md#generic-resolution-boundary).

History calls synchronous `getValue` against deeply readonly-typed, detached declaration-visible local snapshots. Later appended steps still run but cannot enlarge an inherited return's visibility; nested steps expose only processed input/public output. Returned values are detached before receiving defaults. Missing selections, exceptions, unsupported asynchronous results and whole undefined become `{ status: 'failure', error: { code: 'binding', message: 'Binding evaluation failed' } }`; valid selected data rejected by the receiving schema remains `validation`. Saved phases/resumes do not replay Bindings or producer validators. Custom code is trusted, side-effect-free and repeat-safe by contract, not sandboxed or exactly-once. Custom Bindings need no AST method: restore their complete exact Node export. Serialized sequences accept only the five built-ins. Nested absence/encoding remains #86; production Engine guarantees remain #88.

## Registry resolution

```ts
import { Registry } from '@gorchestra/nodes'

const registry = new Registry({
	backends: [
		{
			load: () => ({ status: 'success', version: 'release-7', exports: { Document } }),
		},
	],
})
const result = await registry.resolve({
	type: 'reference',
	module: 'documents',
	export: 'Document',
	selector: 'stable',
})
```

`Registry` copies a fixed ordered backend list; backend internals remain host-owned. Backends receive module plus an optional moving `selector` or exact `version`, never both and never export selection. Omission requests the backend default without normalization. Only `not-found` advances to another backend. The first successful module supplies its exports without merging or export fallback.

Reference success pairs the original Node with a detached `PreparedReferenceNodeAST` containing the exact returned version and no selector. Save `result.ast`; no Node identity wrapper or `toAST()` exists. Exact requests reuse positive module/version cache entries. Independent selector/default resolutions query backends afresh; concurrent identical requests share in-flight acquisition. Valid modules remain cached after export validation fails. Module/export records are shallow frozen copies; live Nodes, helpers and validators are not recursively frozen.

Failures are returned as native Valleyed validation diagnostics or resolution messages. Explicit backend failure strings are forwarded unchanged; hosts own their safe disclosure. Malformed backend results use `Invalid backend result`; unexpected exceptions use `Node resolution failed`. Resolution never invokes authored callbacks. Sequences are supported as construction data; their success contains the constructed Node and complete detached `PreparedNodeAST`. No built-in production loader or public Scope is provided.

## Sequence preparation

```ts
const sequenceResult = await registry.resolve({
	type: 'sequence',
	definitions: {
		Document: { type: 'reference', module: 'documents', export: 'Document', selector: 'stable' },
	},
	steps: [{ id: 'draft', type: 'Document', input: { bind: 'literal', value: 'Draft' } }],
	output: { type: 'boolean' },
	returns: { bind: 'literal', value: true },
})
```

A sequence has optional input schema/ordered steps, required output schema/Binding return, and optional root-only definitions. Local sequences share this explicit namespace; forward names work, cycles/missing names/duplicate local IDs fail before acquisition. No ambient globals or implicit forwarding exists. Every step's input field is required for an input-present child and forbidden for a no-input child, qualified against the actual resolved reference or local sequence capability. The separate recursive `BindingAST` union supports literal/input/step/object/array; unknown variants and unknown record keys reject with native Valleyed paths. Literal data remains opaque.

Preparation validates all declared references and compiles all sequence contracts, including unused definitions, before materialization. Every root/local/unused Binding and recursive composite member is qualified against declared input, prior local IDs and actual input/output capabilities. No evaluation occurs during resolution; only input/step accept paths. Identical module/request-kind/value requests reuse one captured acquisition across exports within the operation; later moving/default operations refresh. Positive exact module cache entries survive subsequent validation failure. Imported Node leaves retain identity; local sequences are privately constructed using captured definitions/imports and retained validators, with no runtime Registry callback.

Sequence input omission retains no input contract and still establishes absent-value preparation. Supplied `{}`, `true` and `false` schemas are input contracts and require an admission payload and child Binding regardless of what their validators accept. Each contract is self-contained: references target the root or actual schema-bearing locations such as `#/$defs/Reviewer`, never annotation/default data such as `#/examples/0` or schema containers. Eligible targets support local recursion, escaped JSON-pointer names, anchors and embedded resource IDs; missing/external/ineligible refs reject before native acquisition. Annotation/default values remain arbitrary data. The same policy applies to code-exported contracts; see the [reference-target decision](../../docs/nodes/adr/2026-12-05-1932-contract-schema-reference-targets.md). Strict violations, unknown formats and unsupported default locations also reject. Validators use strict/allErrors, defaults, formats, no coercion and no additional-property removal. Sequence initial passthrough has unconstrained output; the declared output validator belongs only to finalization. Compilation/schema diagnostics use native Valleyed paths; unexpected resolution exceptions remain generic.

Save `sequenceResult.ast` after narrowing success. Every declared reference is pinned, with ordered steps/Bindings/root namespace otherwise unchanged. Code-authored compositions instead persist through one exact reference to their complete registered export, never callback serialization or automatic chain expansion. InvocationHistory reconstructs prepared sequences using the captured namespace and exact imports, without reinterpreting moving selectors or replaying callbacks.

## Invocation execution

```ts
import { v } from 'valleyed'
import { InvocationHistory, Node, Registry, type InvocationRecord } from '@gorchestra/nodes'

async function checkpointExample() {
	const Document = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_context, invocation) => ({ status: 'success', value: `Release note: ${invocation.input}` }),
	})
	const registry = new Registry({
		backends: [{ load: () => ({ status: 'success', version: 'release-7', exports: { Document } }) }],
	})
	const definition = await registry.resolve({
		type: 'reference',
		module: 'documents',
		export: 'Document',
		selector: 'stable',
	})
	if (definition.status !== 'success') throw new Error('Definition resolution failed', { cause: definition.error })
	const initial = {
		id: 'I1',
		run: ['E1'],
		scope: [],
		stage: { type: 'initial', node: definition.ast, input: 'Draft' },
		turn: { type: 'start' },
	} as const satisfies InvocationRecord
	const context = { registry, getChildResult: () => Promise.resolve({ status: 'none' as const }) }
	let records: InvocationRecord[] = [initial]
	let history = await InvocationHistory.compile(context, JSON.stringify(records), 'I1')
	const prepared = history.prepare()
	if (prepared === null || prepared.status !== 'success') throw new Error('Preparation did not succeed')
	const preparedRecord = { ...initial, prepared: { at: 'host-prepared', outcome: prepared } }
	records = [preparedRecord]
	history = await history.recompile(JSON.stringify(records))
	const returned = await history.run()
	if (returned === null) throw new Error('No new return')
	const returnedRecord = { ...preparedRecord, returned: { at: 'host-returned', outcome: returned } }
	records = [returnedRecord]
	history = await history.recompile(JSON.stringify(records))
	const processed = history.process()
	if (processed === null) throw new Error('No new processed outcome')
	records = [{ ...returnedRecord, processed: { at: 'host-processed', outcome: processed } }]
	const fresh = await history.recompile(JSON.stringify(records))
	return { records, prepared, returned, processed, next: fresh.next(), repeated: fresh.process() }
}

await checkpointExample()
```

This complete example is TypeScript-checked and executed verbatim by `src/history/readme.integration.test.ts`. Its records and `at` labels are local host fixtures, not a DB, production loader or Engine. It retains each phase result, JSON-roundtrips cumulative records and recompiles before planning; `repeated: null` does not acknowledge persistence. Raw and processed checkpoints remain separate even when their values match. This local example produces processed `{ status: 'success', value: 'Release note: Draft' }`. A durable host must retain non-null phase results and save cumulative `prepared`, `returned`, `processed` checkpoints as `{ at: hostTimestamp, outcome }`; no persistence machinery or worker authority is supplied. Check failed preparation before execution; `run()` returns `null` and `process()` settles its Failure without a fabricated return. Repeated/restored completed phases return `null`, not cached checkpoint data or commit acknowledgement. Missing preparation/return prerequisites throw `TypeError` before authored work or exception handling.

`compile(context, unknownRecords, targetId)` snapshots records before any await, accepts objects or JSON array strings through Valleyed, validates full paths/unique IDs/cumulative checkpoint combinations, resolves every saved exact prepared AST, and captures the host Registry once. Invalid history rejects with `TypeError('Invalid invocation history')`; Registry failures reject with `Error('Node definition resolution failed', { cause: result.error })`. `recompile(freshRecords)` returns a new fully compiled history without merging unsaved local phases or sharing pending work. Returned/processed evidence never replays the callback or producer validators. Hosts remain responsible for checkpoint provenance, worker ownership and authorized replay after loss of ownership.

`prepare()`/`process()` use retained synchronous Ajv validators on detached payloads, applying schema defaults without original Pipe execution. Raw returns remain distinct from processed values. Whole-value absence remains absence after JSON omission, never null. NodeContracts retain precise JSON types; serialized history envelopes expose unknown payloads rather than inventing generic precision. Throws become safe phase-specific execution Failures; ordinary rejection becomes validation Failure with structured boundary and no rejected values/Ajv diagnostics.

Authored code sees only `getChildResult(id)` and frozen limits `maxChildrenPerCall: 10`, `maxPayloadBytes: 1_048_576`. Lookup results are detached; hosts must bind lookup scope/auth. The projection is not OS isolation. Concurrent calls on one prepared history share one private pending run and return detached outcomes to joined callers; later calls return `null`. Separate histories are not coordinated.

Processing handles success, domain error with the originating Node's error contract, positive finite wait durations in seconds with its own continuation contract, and structurally validated framework Failure. Wait continuation defaults apply only to a detached processed copy. Invalid wait shape/duration or missing continuation capability becomes unsupported-outcome Failure; continuation rejection uses the `continuation` validation boundary, while validator exceptions use `Node processing failed`. Child-call processing validates one complete 1–10-child batch, exact prepared ASTs and single-use parent-local IDs across stages/scopes/resumes; malformed batches fail safely without child instructions. Its detached continuation defaults through the selected original contract. `next()` supplies ordered/nested advance instructions and omits already admitted valid work. A standalone initial or root final success has no local successor. Every longer child path must match exactly one immediate parent's processed request, including structural JSON input/prepared-AST identity independent of object key order. Requests without admission remain valid planning; parent resume requires all requested children actually admitted and terminal. There is no Engine, storage, timing/readiness, automatic IDs or persistence guarantee.

## Child families and payload limits

A processed child request retains exact `id`, full `PreparedNodeAST`, raw input presence and `run: [...parentRun, id]`. `next()` emits one missing initial-start instruction per request, with `{ execution: { type: 'admit', node }, run, scope: [], stage: { type: 'initial', input? }, turn: { type: 'start' } }`. Before admitting any child, the host compiles the entire prospective family through public `InvocationHistory.compile` to resolve actual referenced capabilities and require/forbid input accordingly, without payload-validator or callback execution. Present wrong-schema input instead fails preparation. The host owns atomic admission and places `execution.node` on each saved child's initial `stage.node`; subsequent advance/resume instructions carry no definition. This local qualification establishes neither production atomicity nor freshness. `process()` and `next()` perform no Registry acquisition. No parent resume accompanies the initial batch.

Children run independently through their own Nodes, stages, nested scopes, waits and descendants. Definition plus canonical processed evidence establishes terminal state: standalone/root-final success, originating domain error or runtime Failure, not intermediate success, wait or raw return. Terminal child completion can produce exactly its requesting parent's same-stage resume, using the parent's original prepared input and immediate processed continuation. Earlier batches must also be admitted and terminal; an existing resume suppresses another instruction. Fresh guarded family reads and atomic checkpoint/admission writes remain host-owned, not established by a local snapshot or this package.

Fixed read-only limits are ten children per call and 1,048,576 compact UTF-8 JSON bytes. Input is bounded before and after validation/defaulting; full start/resume envelope is bounded before authored execution. Input plus continuation share resume's cap. Full raw return and evaluated output are separately bounded, counting punctuation/property names. Deterministic child lineage is runtime metadata, not authored return payload. Oversized raw returns become compact `Node payload exceeds limit` execution Failure; oversized input uses `Node preparation failed`. Processing default expansion preserves raw evidence and becomes compact Failure without replay, truncation, spill, partial batches or successor admission. Serializability exceptions become their owning phase's safe Failure; no extra nested-undefined scan or encoding normalization exists.

## Wait and resume checkpoints

Processed `{ status: 'wait', duration, continuation }` settles the selected turn, so `canWork()` becomes false. `next()` describes one same-stage `{ execution: { type: 'advance' }, run, scope, stage, turn: { type: 'resume', from: currentId } }`, with no saved input/continuation copy. Standalone authored initial resume stage is only `{ type: 'initial' }`; authored step resumes retain their original stage address and `previous`. Sequence framework initial and nested entry stages never resume; a waiting producer is an explicit named authored step. Hosts control due time and atomic admission. Nodes performs no sleep, timer, readiness or timestamp check.

A resume has no own `prepared` checkpoint. Compilation follows `turn.from` through the same full run/scope/stage address to the original successful start preparation, and obtains continuation only from the immediately preceding processed wait or child call. `prepare()` returns `null`; `run()` passes `{ type: 'resume', input: originalPreparedInput, continuation: immediateProcessedContinuation }` to an input-present callback, or omits `input` for a no-input callback. Binding/input/continuation validators are not replayed. A further wait may enable a further resume; multiple resumes from one suspension, missing/self/cyclic/wrong-address links, raw-only suspension and final-stage resume are rejected as invalid history, independently of list order/timestamps. Successful completing resumes enable sequence progression with their own ID, not the suspended start's ID. Existing valid resume admission is omitted by `next()`.

Host interruption is processed-only `{ status: 'failure', error: { code: 'interruption', message: 'Invocation interrupted' } }`, preserving start preparation or its absence. Interrupted resumes still have no own preparation. Restored settled phases return `null` without callback replay; interruption cannot overwrite an accepted raw return. This is checkpoint evidence, not proof that external code or effects stopped.

## Ordered and nested checkpoints

The initial start alone saves `stage: { type: 'initial', node: preparedAST, input? }` with root `scope: []`. Ordinary child stages use `{ type: 'step', stepId, previous }` in the local scope; composed children enter through `{ type: 'nested', previous }` at the enclosing scope extended by their exact step ID. Nested entry establishes only the sequence's own input. Authored work is an explicit named step with its own callback/contracts, not behavior on the framework entry. Its steps and finalizer stay in that scope; successful nested finalization enables the enclosing next step/finalizer. No display-only wrapper Invocation exists.

Stages require processed success from the immediately preceding authored position, not raw return or an unrelated successful record. Finalizers use `{ type: 'final', previous }` referencing the actual last completing turn, regardless of when `.returns()` was declared. History accepts enabled-but-unadmitted work and rejects skipped positions, fake scopes, dangling/cyclic predecessors and competing admissions independently of list order/timestamps.

Each execution has one timestamp-free canonical Invocation map and a private scope tree. Successful summaries reference established processed input/output; enclosing steps receive only nested input and public final output. Preparation evaluates the retained child input Binding and the selected original input validator once. Explicit final preparation succeeds with absent value, final run evaluates the return Binding, and processing applies the public output validator. There is no default inherited initial-output finalizer; the sequence's required Binding return supplies its independent public result. Error/Failure stops enclosing work; originating domain errors are processed once and never revalidated against public aggregate schemas.

`next(): InvocationInstruction[]` returns detached advance descriptors with a start turn for successors or a resume turn for waits, without IDs, timestamps, live Nodes, validators, Bindings, Registry lookup, mutation or admission. The host supplies IDs and checkpoints, appends actual records and recompiles. Repeated `next()` calls are read-only/idempotent. `InvocationRecord<typeof Pipeline>` exposes its selectable preparation/raw/processed payload unions, including precise wait/child-call continuations and distinct start/resume checkpoint combinations; default `InvocationRecord` and restored history envelopes remain unknown-payload types because serialized ASTs cannot infer live Node generics.

Run package checks from the repository root with `pnpm --filter @gorchestra/nodes test` and `pnpm exec tsc -b libs/nodes --pretty false`.
