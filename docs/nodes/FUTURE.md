# Nodes future questions

This page records actual open boundaries and agreed deferrals for the future Nodes package. A deferral is not a selected implementation. Do not turn these into inferred APIs or schema rules.

## Nested absence at a checkpoint

**Status: unresolved and deferred.** Bindings may preserve an accepted absent whole value as an object member or array element until the receiving Pipe processes it. If nested `undefined` survives processing, ordinary JSON persistence loses information: `{ decision: undefined }` reloads as `{}`, and `[undefined, "Draft"]` reloads as `[null, "Draft"]`. That can change program meaning across restart.

No policy is selected to reject such a value, normalize/strip it, substitute null, or encode it losslessly. Revisit before qualifying durable processed-value checkpoints that may contain nested absence. Coverage should include own object members, array positions, undefined-versus-null, input/return boundaries, crash after input checkpoint but before execute, and restart reads without Pipe/effect replay. Portfolio's [checkpoint deferral](../portfolio/FUTURE.md#nested-undefined-checkpoint) is the canonical place for its durable execution implications.

## Remaining Nodes design/qualification

- Exact exported schemas, Node/Registry/Scope public signatures and TypeScript generic contracts remain unimplemented; illustrative forms in focused docs do not select those details.
- The concrete prepared AST/validation schema and diagnostics require implementation. Accepted stage order and semantics must remain intact.
- Runtime readonly enforcement for authored/prepared AST data must protect definition state without recursively freezing trusted live Pipes or their compilation caches. Documentation records the trust boundary, not a mechanism or proof.
- Exact retention/retrievability guarantees of backend immutable module identities need qualification. Cache behavior is a design contract, not a tested Registry.
- Imported module code is trusted executable behavior, not sandboxed by Scope or frozen tables.
- Workflow record/storage methods, adapter transactions/locks, worker scheduling, native Input, cancellation and artifact representation are Portfolio/runtime responsibilities or deferrals; they do not belong in Nodes API assumptions.
