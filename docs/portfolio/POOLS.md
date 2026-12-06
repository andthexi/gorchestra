# Pools and coordination requirements

**Design status:** Accepted runtime boundaries for a future Portfolio implementation. They are requirements, not selected APIs, adapter qualification, or proof of support by `libs/core`.

## Manager lifetime and pool scope

A PoolManager is application-lifetime and discovers persisted Runs to activate and supervise their individual pools. Every WorkPool is specific to one Workflow Run; two Runs do not share a logical pool even when their settings match. The Workflow Run retains its initial runtime-settings snapshot across restart; later Workflow configuration edits affect only new Runs. Pinned implementation/runtime scope belongs to its Run.

A Run's concurrency limit is enforced across cooperating hosts. Only a running invocation claim consumes logical capacity; queued, returned and processed work do not; interruption is a processed Failure, not a separate state. Physical thread/process capacity remains distinct. A `maxWorkers` option is implementation-specific, not a required common WorkPool contract or a replacement for persisted Run admission.

## Worker and supervisor separation

Eligible returned invocations take priority within one Workflow Run. Apply the oldest eligible saved return first, ordered by its first committed adapter-clock return-acceptance time ascending and then immutable invocation identity. Only when that Run has no eligible return does a worker claim the oldest eligible queued invocation, if Run capacity permits; otherwise it waits. This is strict per-Run returned-first priority, not a global drain across Runs. It intentionally offers no queued-work latency or starvation bound if eligible returns keep arriving continuously. Do not infer an alternating policy or persistent fairness counter.

Eligible queued invocations are claimed oldest-first within each Run, with a deterministic tie-breaker and no priority system among queued work. A worker does not prefetch into a local backlog while counting work as running; it claims only work it has immediately available local execution capacity to start. Queued selection and claim require atomic Run-capacity verification.

An independent supervisor thread/process checks overdue ownership and due Waits without consuming an implementation worker slot, including when all worker slots are occupied. It operates separately from implementation workers' execution event loop: a non-yielding synchronous implementation cannot monopolize that supervisor. This separation does not provide a sandbox or a guarantee to kill or stop stuck code. Heartbeat state stores the latest timestamp only; execution/invocation history remains available. Automatic history pruning/compaction and retention settings are deferred.

Work-available notifications and saved pickup hints are nonauthoritative accelerators. Workers reread storage and claim under guards; periodic discovery repairs a lost/stale hint. Hints do not carry authoritative work, grant ownership, or justify rerunning effects.

## Portable storage/adapter requirements

Every authoritative Run transition may touch multiple records, so supported adapters must provide atomic multi-record transactions. A shared transaction-scoped exclusive lock per Workflow Run is acquired before fresh authoritative reads/mutations; after contention, reread state under the lock. This must coordinate across participating hosts/processes, not merely use an in-process mutex. If storage detects loss of lock/transaction ownership and aborts the transaction, the old transaction must no longer be able to commit afterward. A common adapter/storage clock assigns accepted-return times and governs due-time comparisons. Equipped #207 is a dependency for the clock capability; its API and qualification are not delivered here.

Adapter APIs, lock acquisition/release recovery, and clock contract still require qualification. No current adapter or deployment is certified by this design, and no specific broker/pool API is selected.

Claim and owner/heartbeat state are committed before implementation execution. Code and compiled payload validation/defaulting run outside short transactions, so a worker never holds the Run lock while calling user code. Authoring Pipes supply schemas/types only and are not executed. If required storage or coordination is unreachable, the attempted operation fails rather than introducing local outage backoff, retry scheduling, or speculative ownership.
