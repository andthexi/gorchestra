# Registry and Scope

**Design status:** Accepted behavior for a future `libs/nodes`; interface details and runtime qualification remain unimplemented. This document states semantic boundaries, not a backend SDK signature catalog.

Registry owns the public AST-to-live-Node boundary. The [Node AST](AST.md) uses one flat reference/sequence union both for standalone Nodes and named definitions: a reference carries module/export/optional authored version, while a sequence is constructed from its serialized contracts, steps and bindings. Prepared references require the exact resolved version; used globals become saved root definitions. There is no competing import-definition format. Backend acquisition and Scope construction sit behind Registry resolution; the acquisition, immutable-version and captured Scope contracts below remain in effect.

## AST resolution and retained prepared form

`registry.resolve(ast)` accepts authored or already-prepared Node AST data, validates and resolves it, and returns a discriminated result: a success variant containing the live Node, or a failure variant containing an error. It owns the complete preparation flow: detached input capture, shape/cycle checks, reference acquisition, global capture, full validation/schema compilation and construction. Callers do not separately prepare definitions or assemble a Scope. This replaces the standalone `prepareNode(ast, registry)` entry point and its `{ ast, node }` success wrapper, not the established validation stages. Resolution does not throw or reject for invalid ASTs, missing definitions, schema compilation failures, backend exceptions or construction exceptions: these produce the failure variant at this public boundary. The selected variants are `{ status: "success", node: Node }` and `{ status: "failure", error: ResolutionError }`; only ResolutionError data remains open; resolution never returns a partial Node or substitutes another definition on failure.

The selected result shape is:

```ts
type ResolveResult = { status: 'success'; node: Node } | { status: 'failure'; error: ResolutionError }
```

`ResolutionError` is a placeholder for the error contract deferred to [Registry issue #79](https://github.com/andthexi/gorchestra/issues/79), not a selected custom Error class or data shape. Its codes, fields and diagnostics are not selected in this design slice. Success has no error payload; failure has no live Node. For example, a successful caller reads `result.node.toAST()` after narrowing `result.status` to `"success"`; a missing module returns the `"failure"` variant. These declarations describe accepted design, not implemented package types.

The `node` in the success variant retains its complete prepared AST and exposes it through `node.toAST()`. That method reads the retained serializable definition; it does not resolve selectors, consult Registry, execute authored callbacks, evaluate Bindings or validate execution payloads. It serializes neither live code nor validators. Reference resolution retains an exact reference AST; sequence resolution retains its prepared sequence with captured root definitions. Merely retaining a prepared AST on a reusable Node does not put per-run state on that Node.

For example, resolving `{ type: "reference", module: "review-tools", export: "Review", version: "stable" }` yields a success variant whose Node has `toAST()` equal to `{ type: "reference", module: "review-tools", export: "Review", version: "release-7" }` when that is the resolved exact version. Resolving the saved reference again yields a success variant or a failure variant if the required code is unavailable.

This illustrates successful resolution where `stable` resolves to `release-7`, not an implemented SDK example or finalized error-handling signature. Restoration requires that exact version and does not reinterpret it as a moving selector. Portfolio saves `preparedAST`, not `node`; Nodes itself performs no persistence or execution. Output ownership must protect the retained definition from caller mutation; its concrete readonly/copy mechanism remains implementation work. Code-authored compositions use the whole-export reference boundary below; resolving an AST does not serialize arbitrary callbacks.

Each successful `registry.resolve(ast)` call returns a distinct Node carrying that resolution's own prepared AST. Registry caches reusable module code, not these result Nodes; behavior and compiled validators may be shared without mutating cached exports or another result's retained definition. Even calls sharing an in-flight acquisition receive distinct result Nodes. This adds no synthetic composition stage or per-run state.

For example, a module may export `Review` and `ReviewAlias` as the same live Node object. Resolving the two exact references produces distinct Nodes: the first retains `export: "Review"` and the second retains `export: "ReviewAlias"`. Later resolutions cannot change either result's `toAST()`, and the shared cached export remains unchanged. The concrete internal association/construction mechanism still needs implementation; resolving a reference preserves the selected behavior and capabilities rather than cloning or executing authored code.

## Code-authored compositions as whole-export references

To save a directly code-authored composition, export the complete Node from a module available through Registry and resolve a reference to that export. The saved prepared AST is one exact reference to the complete composition, not an automatically generated sequence describing its private initial callback, steps or finalizer. Its internal code and composition stay behind the module/export/version identity. This requires Registry retrievability, not a newly selected registration API or automatic package publication.

For example, a registered `document-tools` module may contain:

```ts
export const Pipeline = Document.step('review', Review, Binding.input())
```

After resolving that module's `Pipeline` export at exact version `release-7`, the result Node's `toAST()` is:

```json
{
	"type": "reference",
	"module": "document-tools",
	"export": "Pipeline",
	"version": "release-7"
}
```

This is an illustrative design example assuming compatible Document/Review input contracts, not compiled SDK usage. Restoration loads the complete exported Pipeline and preserves its original initial behavior and internal composition. Individual internal steps need no separate saved references merely to serialize this Pipeline. A locally built composition without such a retrievable export remains usable locally but has no supported persisted representation; do not infer its identity from function text or automatically expand it into a sequence AST. Nodes resolved from sequence ASTs still retain those prepared sequences for `toAST()`; this whole-export rule does not convert them into references or require publishing them.

## Acquisition and exact identity

One acquisition operation snapshots the configured backend list and order. It tries backends sequentially; the first non-null module result wins. A null module continues to the next backend. Once a backend supplies a module, all requested exports come from that module: a missing export does not fall through to another backend or merge export tables. A non-null module with an absent export remains a module-level hit. Operational errors stop acquisition; they are not absence and trigger no automatic retry. For example, if the first backend misses `document-tools`, the next may provide it; if that selected module lacks `Review`, a later backend cannot fill that export.

A requested selector (including omitted version) is passed to backend resolution unchanged. The backend owns selector syntax and interpretation. A successful result supplies a required exact returned version. Returned exact versions identify immutable retrievable code; a pinned identity must not redirect to a moving tag. Registry does not invent semver rules, normalize omission to `latest`, or install packages. For example, `stable` may return `release-7`; if `stable` later returns `release-8`, an already prepared Node AST pinned to `release-7` still resolves only to that immutable `release-7` identity.

Persistent positive cache entries are keyed only by `(module, returnedExactVersion)`. Selector requests query backends afresh; an exact-identity request can use its exact cache entry. Cache misses, null results and exceptions are not cached. Concurrent identical `(module, requestedVersion)` acquisitions may share an in-flight promise, removed on settlement; this does not persist a selector alias. If separate acquisitions converge on an exact key, the first cached value wins: do not merge or overwrite exports. Cached module records and their shallow-copied export tables are frozen snapshots; live exported Nodes/validators and helper values are not recursively frozen.

An exact request that returns a different version fails resolution; it is not a miss to substitute or retry. Any internal acquisition exception is contained in the public failure result. Successful exact-key cache entries are positive-only and remain for the lifetime of that Registry instance, with no expiry or invalidation API. Backend retention and external immutable-version qualification are not proof of deployment behavior.

## Captured Scope

Preparation creates a Scope from prepared serializable definitions and a copied, frozen loaded-value mapping. A later mutation/reconfiguration of the source Registry or mapping cannot redirect existing Scope lookups. Trusted live Node/validator values are reused, not recursively frozen.

Local declarations override same-named globals. A present local null/unresolved entry blocks fallback; an absent local name may resolve from captured globals. Available exports that are not Nodes stay visible until validation rejects them as non-Node values; `has` describes availability, not validity. Imported helpers do not become Nodes merely because they are present.

The successful prepared AST captures globals used by its root and retained local sequences as serializable root definitions, preserving names and exact resolved identities. A restored run uses those saved definitions, not the current global mapping. This does not serialize or snapshot every live global/helper value. The Node in Registry's success variant retains that completed construction data for `toAST()`; a bare live object is not a substitute for it. See [Complete prepared form](AST.md#complete-prepared-form).

The Scope surface is `get`, `has`, and `build`. `has` is nonconstructing and does not execute or consult a mutable Registry. `get` returns a captured imported/global value or constructs a local authored Node through private, uncached `#buildNode`; unknown names return null. `build(ast)` constructs the prepared root without a synthetic registered name or Scope mutation. Scope captures its values; it has no live Registry callbacks for runtime lookup.

## Validation and construction order

Registry resolution validates reference/sequence shapes and authored cycles before backend acquisition. It then acquires references and prepares a captured Scope for a sequence, validates the full AST and every declared Registry reference (including unused references and non-Node exports), checks all step type references before materializing local sequences, and only then constructs every local sequence and the root with retained prepared construction data. A standalone reference yields its selected Node behavior and exact reference AST without a synthetic sequence wrapper. Invalid references block later local construction. Scope construction never executes Nodes or evaluates runtime bindings. Binding-reference availability is runtime `steps.get` work, not an AST construction prepass.

Validation stages collect ordinary sibling errors through the selected Valleyed all-errors behavior, then stop at the next stage if invalid. Internal construction/acquisition exceptions stop the operation; Registry contains them in its public failure result rather than rejecting. Scope does not convert a construction exception to null, and no later backend or construction stage is tried as an implicit remedy.
