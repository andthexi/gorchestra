# Registry and Scope

**Design status:** Accepted behavior for a future `libs/nodes`; interface details and runtime qualification remain unimplemented. This document states semantic boundaries, not a backend SDK signature catalog.

Registry provides access to live registered Node definitions. The [Node AST](AST.md) uses one flat reference/sequence union both for standalone Nodes and named definitions: a reference carries module/export/optional authored version, while a sequence is constructed from its serialized contracts, steps and bindings. There is no competing import-definition format. Engine requests remain serializable rather than containing live Nodes; exact runtime integration, scope restoration and selector-versus-pinned representation remain unresolved. These boundaries do not change the acquisition, immutable-version or captured Scope contracts below.

## Acquisition and exact identity

One acquisition operation snapshots the configured backend list and order. It tries backends sequentially; the first non-null module result wins. A null module continues to the next backend. Once a backend supplies a module, all requested exports come from that module: a missing export does not fall through to another backend or merge export tables. A non-null module with an absent export remains a module-level hit. Operational errors stop acquisition; they are not absence and trigger no automatic retry. For example, if the first backend misses `document-tools`, the next may provide it; if that selected module lacks `Review`, a later backend cannot fill that export.

A requested selector (including omitted version) is passed to backend resolution unchanged. The backend owns selector syntax and interpretation. A successful result supplies a required exact returned version. Returned exact versions identify immutable retrievable code; a pinned identity must not redirect to a moving tag. Registry does not invent semver rules, normalize omission to `latest`, or install packages. For example, `stable` may return `release-7`; if `stable` later returns `release-8`, an already prepared Node AST pinned to `release-7` still resolves only to that immutable `release-7` identity.

Persistent positive cache entries are keyed only by `(module, returnedExactVersion)`. Selector requests query backends afresh; an exact-identity request can use its exact cache entry. Cache misses, null results and exceptions are not cached. Concurrent identical `(module, requestedVersion)` acquisitions may share an in-flight promise, removed on settlement; this does not persist a selector alias. If separate acquisitions converge on an exact key, the first cached value wins: do not merge or overwrite exports. Cached module records and their shallow-copied export tables are frozen snapshots; live exported Nodes/Pipes and helper values are not recursively frozen.

An exact request that returns a different version throws `TypeError`; it is not a miss to substitute or retry. Successful exact-key cache entries are positive-only and remain for the lifetime of that Registry instance, with no expiry or invalidation API. Backend retention and external immutable-version qualification are not proof of deployment behavior.

## Captured Scope

Preparation creates a Scope from prepared serializable definitions and a copied, frozen loaded-value mapping. A later mutation/reconfiguration of the source Registry or mapping cannot redirect existing Scope lookups. Trusted live Node/Pipe values are reused, not recursively frozen.

Local declarations override same-named globals. A present local null/unresolved entry blocks fallback; an absent local name may resolve from captured globals. Available exports that are not Nodes stay visible until validation rejects them as non-Node values; `has` describes availability, not validity. Imported helpers do not become Nodes merely because they are present.

The Scope surface is `get`, `has`, and `build`. `has` is nonconstructing and does not execute or consult a mutable Registry. `get` returns a captured imported/global value or constructs a local authored Node through private, uncached `#buildNode`; unknown names return null. `build(ast)` constructs the prepared root without a synthetic registered name or Scope mutation. Scope captures its values; it has no live Registry callbacks for runtime lookup.

## Validation and construction order

Node AST preparation validates reference/sequence shapes and authored cycles before Registry work. It then acquires references and prepares a captured Scope for a sequence, validates the full AST and every declared Registry reference (including unused references and non-Node exports), checks all step type references before materializing local sequences, and only then constructs every local sequence and the root. A standalone reference returns its acquired Node without a synthetic sequence wrapper. Invalid references block later local construction. Scope construction never executes Nodes or evaluates runtime bindings. Binding-reference availability is runtime `steps.get` work, not an AST construction prepass.

Validation stages collect ordinary sibling errors through the selected Valleyed all-errors behavior, then stop at the next stage if invalid. Genuine construction/acquisition exceptions retain their own boundaries; Scope does not convert a construction exception to null.
