# Durable Workflow Run execution

**Design status:** Accepted execution semantics for a future Portfolio runtime, not an implemented persistence protocol or qualified adapter guarantee. Node authoring semantics are in [Nodes authoring](../nodes/AUTHORING.md) and [composition](../nodes/COMPOSITION.md).

## Stable stages and invocation turns

A chain execution has a stable initial stage and stable step stages. The initial stage key is its parent execution plus `stage: "initial"`; a step stage key is parent execution plus `stage: "step"` and the exact authored `stepId`. Each stage execution has separate eligible start/resume invocations and its processed input, continuation and terminal result. For example, a Review stage may have three start/resume turns as it waits twice and succeeds; all three belong to the same stable Review execution. Resuming a waiting child reuses that stage execution; it does not create a new stage or rerun completed initial work. Nested chain stages are private to the nested execution; the outer step observes only its processed input and public output.

Initial stage alone processes and checkpoints the enclosing chain input. The enclosing chain reads that processed value; it must not process it through the initial input Pipe a second time. Appended and nested child stages own their own input processing.

## Unified persisted work and checkpoints

Persisted work distinguishes framework chain advancement (`work: "chain"`) from authored stage execution (`work: "execute"`) in the same worker queue. The initial stage, each child stage and the enclosing chain have stable state; there is no separate final `.returns` stage. Final return assembly and output processing are saved on the enclosing chain's invocation. Completed return/application work is read from saved state, not recomputed through Node Pipes.

The lifecycle for admitted invocation work is queued, running, returned, processed. Claims, admission, returned-result application, interruption and eligibility transitions require fresh authoritative reads and atomic guarded persistence. Stage completion and enclosing-chain eligibility commit together. The next-stage raw input is selected outside the short storage lock from pure factories and saved summaries; a transaction-scoped Run lock then rechecks eligibility and atomically admits/finds the uniquely keyed stage and advances chain progress. Recovery before commit can repeat pure selection; recovery after commit reuses the admitted stage. Terminal error/failure does not admit later normal-path work. The adapter must also supply fresh reads and a storage clock: timing Wait from worker wall time is not authoritative, and selecting work from a stale pre-lock view cannot establish admission.

A waiting enclosing chain releases its worker slot and waits on persisted progress. That permits a one-slot Pipeline to admit and wait for Review, let Review run/suspend/resume, then advance Pipeline without deadlock or replay. Notifications only accelerate pickup; persisted state is authoritative. Nested chains also remain a single outer stage to their caller: their internal execution keys and step summaries do not leak into the parent's steps. No child receives parent input implicitly; each child argument is selected explicitly by its parent factory or AST input Binding.

## Pipes, effects, and uncertain outcomes

Run Node input/return Pipes outside short authoritative storage transactions while the invocation is running. Commit processed input before calling execute. Execute effects happen only after that input checkpoint; save processed return with a guarded running-to-returned transition. Application of a saved return performs framework state, eligibility and admission checks without rerunning author Pipes. Saved processed input, continuation, outcome and child results are not revalidated merely to resume/read them.

A pipe or pure factory may repeat only where its result was not durably committed; it must be repeat-safe. A committed execute effect/result is never replayed because a notification was lost or a worker restarted. Persistence uncertainty is not evidence that work was absent and is not replay authority. Ownership loss yields a shared `interrupted` runtime failure if no return was accepted; it does not prove physical process stop or undo effects.

## Proven persisted inconsistency

A proven persisted execution/invocation relationship or lifecycle inconsistency terminally fails the entire affected Workflow Run, preserving the offending evidence and excluding its queued/returned processing and progression. No further invocation work is admitted to or processed for that Run; it is not reopened or repaired in place. The failure is established only after a fresh, authoritative read under the Run lock proves the inconsistency. An invalid implementation return is an ordinary Node contract failure, not by itself persisted-state corruption; a transient storage error is likewise distinct. If storage cannot safely record the terminal Run failure, report that local limitation rather than claiming it committed. Already-running implementations may still save valid owner-guarded heartbeats/returns as evidence, but these cannot advance or reopen the failed Run. This disposition does not imply cancellation, physical termination, or absence of external effects.

## Child results, Wait, and limits

`getChildResult(id)` reads one scoped child and returns `none`, `pending`, `success`, domain `error`, or runtime `failure`; pending hides queued/running/suspended details. Success/error values may be absent. Reads are detached processed snapshots and do not replay producer Pipes. There is no caller-selected generic result type or `getChildren` enumeration. Invalid IDs/storage reads fail as operations, not as `none`.

Child IDs are nonblank strings preserved exactly and single-use per parent Node execution across resumes. A CallChildren return must contain 1–10 children as one atomic batch. An empty child map is an invalid execution contract outcome: it admits no children and does not suspend. Invalid or over-limit batches admit none. Read-only `context.limits` exposes fixed `maxChildrenPerCall: 10` and `maxPayloadBytes: 1_048_576`; both the reference and fields are read-only and have no runtime override.

The 1 MiB limit is 1,048,576 bytes of compact UTF-8 JSON, counting structural punctuation and property names, and is checked separately for each evaluated execution input, the complete start/resume invocation envelope, the complete implementation-return envelope, and evaluated root/chain output. On resume, processed input and continuation share the complete envelope's cap; individually fitting values do not exempt an oversized combined envelope. The complete return includes value/error, continuation, and all requested children. These are separate payload checks, not one aggregate Run quota or a promise of backend transaction fit.

An oversized evaluated input or invocation envelope fails before calling `execute`. An oversized return or derived root/chain output becomes a compact framework runtime failure for the affected Node; an oversized root result fails its Workflow Run through normal guarded settlement. Runtime failure messages must themselves fit. Do not truncate, split or spill a payload, admit a partial child batch, advance downstream work, replay execute, or automatically store artifacts. Large-artifact support remains deferred. Adapter/runtime byte handling is not qualified by this design.

Wait duration is a positive finite number of seconds. Due time is measured from the storage-adapter time sampled when the returning outcome is accepted, not worker completion or a local timer. All already-started children must be terminal before a waiting parent becomes eligible. Per-child early resumption and cancellation are deferred.

Runtime failure payloads use the shared closed code set (`execution`, `validation`, `interrupted`, `binding`) with a message only. Do not include raw input, rejected values, AST bindings, raw diagnostics, or source payloads. A concrete formatter is not selected. If validation diagnostics are non-JSON or make the complete failure envelope exceed the payload limit, replace them with a compact framework-written `execution` failure message; never include the raw diagnostic/value or truncate it. If an author returns an invalid failure payload, use a safe framework-generated `execution` failure with the exact message `Node returned an invalid failure payload`. Neither fallback may bypass size checks or trigger execute replay.

## Isolation and integrity

Detach author-returned outcomes before processing, detach processed persisted values, and pass detached input/continuation/child-result values into author code. Author mutation cannot change canonical saved state unless a new outcome is explicitly accepted. Runtime must still check ownership and authoritative state at transitions; types and detached copies do not establish cross-process authority.

Open nested `undefined` checkpoint behavior is not resolved; see [canonical checkpoint deferral](FUTURE.md#nested-undefined-checkpoint). This is a blocker to claiming lossless durable handling for a Pipe that preserves nested absence.
