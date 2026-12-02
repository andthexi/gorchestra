# Nodes future questions

This page records actual open boundaries and agreed deferrals for the future Nodes package. A deferral is not a selected implementation. Do not turn these into inferred APIs or schema rules.

## Nested absence in serialized values

**Status: unresolved and deferred.** Bindings may preserve an accepted absent whole value as an object member or array element until the receiving Pipe processes it. If nested `undefined` survives processing, ordinary JSON serialization loses information: `{ decision: undefined }` reloads as `{}`, and `[undefined, "Draft"]` reloads as `[null, "Draft"]`. That can change program meaning when the serialized value is later restored.

No policy is selected to reject such a value, normalize/strip it, substitute null, or encode it losslessly. Revisit before qualifying serialization/restoration of processed values that may contain nested absence. Coverage should include own object members, array positions, undefined-versus-null, input/return boundaries, interruption after input processing but before authored run, and restored reads without Pipe/effect replay. A consuming runtime decides whether and how it durably checkpoints these values.

## Remaining Nodes design/qualification

- Exact exported schemas, Node/Registry/Scope public signatures and TypeScript generic contracts remain unimplemented; illustrative forms in focused docs do not select those details.
- The concrete prepared AST/validation schema and diagnostics require implementation. Accepted stage order and semantics must remain intact.
- Runtime readonly enforcement for authored/prepared AST data must protect definition state without recursively freezing trusted live Pipes or their compilation caches. Documentation records the trust boundary, not a mechanism or proof.
- Exact retention/retrievability guarantees of backend immutable module identities need qualification. Cache behavior is a design contract, not a tested Registry.
- Imported module code is trusted executable behavior, not sandboxed by Scope or frozen tables.
- Persistence adapters, transactions/locks, scheduling, native Input, cancellation and artifact representation are host/runtime responsibilities or deferrals, not Nodes API assumptions.
