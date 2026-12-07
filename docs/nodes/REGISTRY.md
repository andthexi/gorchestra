# Registry and Scope

**Status:** Registry reference/sequence preparation is implemented in `libs/nodes` with host-provided backends; production loader/retention guarantees remain host-owned. This document states semantic boundaries, not a backend SDK signature catalog.

Registry owns the public AST-to-live-Node boundary. The [Node AST](AST.md) uses one flat reference/sequence union both for standalone Nodes and named definitions: a reference carries module/export and mutually exclusive optional selector or exact version, while a sequence is constructed from its serialized contracts, steps and bindings. Prepared references require the exact resolved version; sequence step names require explicit root definitions, with no ambient globals or built-in global module. There is no competing import-definition format. Backend acquisition and Scope construction sit behind Registry resolution; the acquisition, immutable-version and captured Scope contracts below remain in effect.

## AST resolution and retained prepared form

`registry.resolve(ast)` accepts authored or already-prepared Node AST data, validates and resolves it, and returns a discriminated result: success contains the executable Node and its complete prepared AST; failure contains an error. It owns the complete preparation flow: detached input capture, shape/cycle checks, reference acquisition, full validation/schema compilation and construction. Callers do not separately prepare definitions or assemble a Scope. Resolution does not throw or reject for invalid ASTs, missing definitions, schema compilation failures, backend exceptions or construction exceptions: these produce the failure variant at this public boundary. Resolution never returns a partial Node/AST pair or substitutes another definition on failure.

The selected result and error shapes are:

```ts
type ResolutionError = { code: 'validation'; pipeError: PipeError } | { code: 'resolution'; message: string }

type ResolveResult =
	{ status: 'success'; node: Node; ast: PreparedNodeAST } | { status: 'failure'; error: ResolutionError }
```

Both error variants remain under `status: 'failure'`. Validation retains the native Valleyed `PipeError`, including its existing paths and collected messages; do not rebuild those diagnostics or add a parallel Registry path format. Other resolution failures carry `code: 'resolution'` and a plain `message` string. Success has no error payload; failure has neither Node nor prepared AST. After narrowing to success, callers use `result.node` for behavior and `result.ast` for persistence. Classification is by boundary: invalid ASTs or contract schemas, definition cycles, duplicate step IDs, missing definitions/exports and non-Node exports produce `validation` with native PipeError diagnostics. Backend failure results, exact-version mismatches and unexpected acquisition/construction exceptions produce `resolution` with a message string. Expected backend failures use result variants; the unexpected-exception case is a defensive boundary, not execution of authored `run`. Explicit backend failure strings are forwarded unchanged as resolution messages; the host-authored backend owns making them safe to expose. Unexpected thrown/rejected acquisition or construction exceptions use the generic message `Node resolution failed`, without exposing exception text, stack or arbitrary thrown values. Validation retains native PipeError diagnostics. These contracts belong to [Registry issue #79](https://github.com/andthexi/gorchestra/issues/79). Source owns exact implemented declarations; the result/diagnostic boundaries shown here are available.

`Node` has no `toAST()` method and does not need to retain resolution-specific AST identity. The success result pairs executable behavior with detached prepared construction data: an exact reference AST for a reference, or a prepared sequence with captured root definitions for a sequence. Reading the returned AST performs no lookup, execution, Binding evaluation or payload validation and serializes neither live code nor validators.

For example, resolving `{ type: "reference", module: "review-tools", export: "Review", selector: "stable" }` yields `result.ast` equal to `{ type: "reference", module: "review-tools", export: "Review", version: "release-7" }` when that is the resolved exact version. Resolving the saved reference again yields success or failure if the required code is unavailable.

This illustrates the implemented result shape when `stable` resolves to `release-7`; a production backend is not supplied here. Restoration requires that exact version and does not reinterpret it as a moving selector. Portfolio saves `result.ast`, not `result.node`; resolution itself performs no persistence or execution. Returned AST data must be detached from caller input, cached records and executable definition state. Initial preparation needs that AST for saving pinned definitions; history compilation already has the saved AST and uses the resolved Node without replacing the admission definition.

Reference resolutions may reuse cached exported Node instances and compiled validators. No distinct Node wrapper or identity mutation is required solely to attach a prepared AST; each result supplies its own detached AST. Preserve reusable behavior and definition immutability without synthetic stages or per-run state on Nodes.

For example, a module may export `Review` and `ReviewAlias` as the same live Node object. Both resolutions may return that same Node while their result ASTs preserve `export: "Review"` and `export: "ReviewAlias"` respectively. Neither resolution changes the shared export or another result's AST.

## Code-authored compositions as whole-export references

To save a directly code-authored composition, export the complete Node from a module available through Registry and resolve a reference to that export. The saved prepared AST is one exact reference to the complete composition, not an automatically generated sequence describing its explicit authored children, steps or finalizer. Its internal code and composition stay behind the module/export/version identity. This requires Registry retrievability, not a newly selected registration API or automatic package publication.

For example, a registered `document-tools` module may contain:

```ts
export const Pipeline = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
	.step('initialWork', Document, (b) => b.literal('Draft'))
	.step('review', Review, (b) => b.literal('Draft'))
```

After resolving that module's `Pipeline` export at exact version `release-7`, `result.ast` is:

```json
{
	"type": "reference",
	"module": "document-tools",
	"export": "Pipeline",
	"version": "release-7"
}
```

This is an illustrative design example assuming compatible Document/Review input contracts, not compiled SDK usage. Restoration loads the complete exported Pipeline and preserves its original initial behavior and internal composition. Individual internal steps need no separate saved references merely to serialize this Pipeline. A locally built composition without such a retrievable export remains usable locally but has no supported persisted representation; do not infer its identity from function text or automatically expand it into a sequence AST. Sequence resolution returns the prepared sequence as `result.ast`; this whole-export rule does not convert it into a reference or require publishing it.

The implemented [Binding factory/subclass contract](COMPOSITION.md#approved-binding-factory-design) preserves this whole-export boundary. A code-authored Pipeline may retain consumer Binding subclasses with compatible synchronous `getValue()` methods; restoring its exact export restores that code without a serialization hook or custom AST variant. Serialized sequence ASTs instead validate and reconstruct only the five built-in Binding forms. Qualification checks local predecessor IDs and available input/output channels, including unused definitions and recursive composites, without evaluating Bindings or running producer validators. No-input Sequences forbid input selection and no-input steps have no input channel. The package tests qualify generic mechanics and real AST/runtime integration; this establishes no production loader, retention or Engine guarantee.

## Acquisition and exact identity

Construct Registry with `new Registry({ backends })`, copying the ordered backend list at construction. Configuration is fixed for that instance: no add/remove/reorder backend API. A changed configuration requires a new Registry with a fresh cache. An empty list is valid for self-contained sequences; references unavailable from that list fail resolution. Registry has no default module loader or globals configuration. Backend implementation state is not recursively copied or frozen; fixed configuration does not prove external code availability or immutability.

This delivery implements Registry and its backend interface, not concrete filesystem, package-discovery or network loaders. Production acquisition is host-provided through that interface. Integration tests supply deterministic backends returning actual Node instances and exercise real Registry, schema, composition and history behavior; they do not claim external-loader qualification or introduce a global namespace.

Backends return result variants rather than throwing for expected operational failures. Acquisition tries the configured backends sequentially; the first successful module result wins. A `not-found` result means this backend lacks the requested module/version and continues to the next backend; an outage or access error is `failure`, not `not-found`. Once a backend supplies a module, all requested exports come from that module: a missing export does not fall through to another backend or merge export tables. Success with an absent export remains a module-level hit. An operational failure result stops acquisition; it is not absence and triggers no automatic retry. The result variants are `success`, `not-found` and `failure`; backend failure carries a plain string diagnostic. For example, if the first backend misses `document-tools`, the next may provide it; if that selected module lacks `Review`, a later backend cannot fill that export.

A reference's optional `selector` and `version` fields are mutually exclusive. `selector` requests backend interpretation; `version` requests an exact immutable identity. Omitting both requests the backend's default without normalization to `latest`; supplying both fails validation before acquisition. Preserve the request kind and supplied string unchanged across acquisition, rather than guessing exactness from version spelling. A successful result supplies a required exact returned version; preparation removes `selector` and stores that returned `version`. The backend owns selector syntax/default interpretation, not the meaning of an exact request. For example, `selector: "stable"` may resolve to `version: "release-7"`; a later selector resolution may return `release-8`, but the saved `version: "release-7"` can only load that identity. Conversely, `version: "stable"` requests immutable code literally named `stable`, never a moving selector. Backends expose `load(request)`, where request contains `module` and mutually exclusive optional `selector` or `version` fields, matching reference request intent but excluding the selected export. The method returns a result variant synchronously or asynchronously; Registry always awaits it. Success supplies exact `version` and `exports`; absence and operational failure must remain distinguishable for backend ordering. Expected operational errors use the failure variant, not throws/rejections. Unexpected implementation exceptions remain contained by Registry's public failure boundary rather than treated as absence. Registry does not invent semver rules or install packages.

The backend result shape is:

```ts
type BackendLoadResult =
	| { status: 'success'; version: string; exports: Record<string, unknown> }
	| { status: 'not-found' }
	| { status: 'failure'; error: string }
```

Backend failure uses a plain `error: string`, without a message wrapper or separate BackendError type. For example, `{ status: 'failure', error: 'Module store access denied' }` stops acquisition. `not-found` carries no module or error; `failure` carries no exports. Export values remain unknown at this boundary so Registry can distinguish missing exports from available non-Node values during validation. Registry wraps non-validation resolution failures as `{ code: 'resolution', message }`; the backend's explicit error string is forwarded unchanged as `message`, with the backend responsible for safe public diagnostics.

Validate unknown backend results through Valleyed Pipes before interpreting or caching them. A malformed result is a backend contract violation, not an invalid caller AST: return `{ status: 'failure', error: { code: 'resolution', message: 'Invalid backend result' } }`, stop acquisition, cache nothing from that result and do not try another backend. For example, success with an absent version or non-record exports is invalid. A structurally valid export mapping containing a non-Node selected value remains a separate reference-validation failure.

Persistent positive cache entries are keyed only by `(module, returnedExactVersion)`. Selector requests query backends afresh; an exact-identity request can use its exact cache entry. Not-found results, failure results and unexpected exceptions are not cached. Concurrent identical acquisitions may share an in-flight promise keyed by module, request kind (default/selector/exact) and supplied value, removed on settlement; this does not persist a selector alias. If separate acquisitions converge on an exact key, the first cached value wins: do not merge or overwrite exports. Cached module records and their shallow-copied export tables are frozen snapshots; live exported Nodes/validators and helper values are not recursively frozen.

Within one `resolve(ast)` operation, acquire each identical module/request only once and reuse its captured result across all declared exports, including repeated requests encountered after acquisition settles. Request identity includes module, default/selector/exact kind and supplied value, not export name. Matching selector/default requests therefore pin to one module version for that operation even if backend selectors move while preparation is running. This operation-local reuse ends with resolution; later independent selector/default resolutions query backends afresh rather than using a persistent selector alias.

Successfully acquired, validated module records remain cached even when later reference or AST validation fails. Cache module acquisition, not whole AST resolution or per-export failure. For example, a missing `Review` export can fail resolution while a later exact request for `Publish` reuses that same cached module. Backend failures, not-found results and malformed module records create no cache entry; a failed resolution does not roll back previously established valid cache entries.

An exact request that returns a different version fails resolution; it is not a miss to substitute or retry. Any internal acquisition exception is contained in the public failure result. Successful exact-key cache entries are positive-only and remain for the lifetime of that Registry instance, with no expiry or invalidation API. Backend retention and external immutable-version qualification are not proof of deployment behavior.

## Captured Scope

Preparation creates a Scope from prepared serializable definitions and a copied, frozen loaded-value mapping. A later mutation/reconfiguration of the source Registry or mapping cannot redirect existing Scope lookups. Trusted live Node/validator values are reused, not recursively frozen.

Scope contains only explicitly declared root definitions. Missing names and present null/unresolved entries have no fallback. Available exports that are not Nodes stay visible until validation rejects them as non-Node values; `has` describes availability, not validity. Imported helpers do not become Nodes merely because they are present.

The successful prepared AST preserves explicit root definitions and their exact resolved identities. Registry returns that construction data as `result.ast` alongside the executable Node; a bare live object is not a substitute. No globals configuration, implicit imports, global-name fallback or special module named `global` is included in this delivery. Any future host-module facility requires a separate decision; no fixed version or behavior promise is selected here. See [Complete prepared form](AST.md#complete-prepared-form).

Scope is internal to Registry, not a public package export or part of a resolution result. Consumers cannot assemble a Scope or separately call its lookup/construction methods to bypass preparation; `registry.resolve(ast)` is the public boundary. Internally, availability checks are nonconstructing, imported lookups use captured values and local construction uses validated definitions. Root construction requires no synthetic registered name or Scope mutation. Scope has no live Registry callbacks for runtime lookup; exact internal method names are implementation details.

## Validation and construction order

Registry resolution validates reference/sequence shapes and authored cycles before backend acquisition. It then acquires references and prepares a captured Scope for a sequence, validates the full AST and every declared Registry reference (including unused references and non-Node exports), checks all step type references and qualifies Binding presence against each actual imported/local input capability before materializing local sequences, and only then constructs every local sequence and the root with retained prepared construction data. A standalone reference yields its selected Node behavior and exact reference AST without a synthetic sequence wrapper. Invalid references block later local construction. Scope construction never executes Nodes or evaluates runtime bindings. Input Binding presence is a construction prerequisite: every input-present child requires one Binding and every no-input child forbids one. This includes unused local definitions and supplied `{}`/boolean schemas. Qualification evaluates no Binding, payload validator or callback. Every root/local/unused Binding and recursive composite member is qualified against local declaration-visible input, preceding IDs and actual input/output channels. Materialization reconstructs only built-ins; custom code stays behind whole-Node references.

Validation stages collect ordinary sibling errors through the selected Valleyed all-errors behavior, then stop at the next stage if invalid. Internal construction/acquisition exceptions stop the operation; Registry contains them in its public failure result rather than rejecting. Scope does not convert a construction exception to null, and no later backend or construction stage is tried as an implicit remedy.
