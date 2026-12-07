# Nodes future questions

This page records unresolved boundaries and explicit deferrals. Current implemented usage belongs to the [Nodes package](../../libs/nodes/README.md); accepted contracts belong to their focused documents.

## Remaining Binding boundaries

Custom Bindings have no serialized variant or automatic AST conversion; persistence requires an exact reference to the complete exported Node. Type checking cannot prove schema fidelity, repeat-safe calculations or physical exactly-once execution. Nested-absence preservation/encoding remains the separate [follow-up #86](https://github.com/andthexi/gorchestra/issues/86); no normalization or JSON scanner is selected. Supported built-in usage belongs to the [package](../../libs/nodes/README.md).

## Execution hosts

[Execution engines #88](https://github.com/andthexi/gorchestra/issues/88) owns runtime interfaces, storage support/qualification, guarded freshness/preload, transaction locks, checkpoint provenance, worker ownership/deadlines, physical cancellation/isolation and atomic admission. Registry/backend I/O must remain outside short storage transactions while progression uses fresh guarded family evidence; no production preload/cached-only API or host mechanism is selected here. Public compilation of an entire prospective family qualifies required/forbidden input against actual referenced definitions before child admission. This test-host protocol and deterministic JSON/backend/child-result checks establish no DB atomic commit, freshness, physical restart or authorization guarantee. An interruption checkpoint does not prove executable code or external effects stopped.

Hosts must retain/retrieve executable code at saved exact module versions, bind child lookup to authorized parent scope and safeguard runtime definitions without recursively freezing trusted live Nodes or validator internals. Concrete filesystem/package/network loaders remain host-provided and unqualified by this package. Imported module code is trusted executable behavior, not sandboxed by Scope or frozen tables. No ambient globals or built-in global module is selected; a future host-module facility requires its own decision.

Native Input, cancellation and artifact representation remain explicit deferrals rather than inferred Nodes APIs. Portfolio/Core migration is separate; current Core contracts remain authoritative until approved source migration. The separate [nested-absence follow-up #86](https://github.com/andthexi/gorchestra/issues/86) remains open before claiming lossless durable checkpoints for affected values.
