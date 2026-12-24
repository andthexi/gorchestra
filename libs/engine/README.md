# @gorchestra/engine

Private ESM package for goal execution over persistent Call/Round records. `Engine` composes responsibility modules for admission, claims, execution, settlement, recovery, resumption and continuous consumption; a host subclass supplies payload-free `publish` and active-before-return `subscribe` notification hooks. The same-process `InMemoryStore` is a test fixture under `src/testing/in-memory-store`, not a production adapter or public export.

## Operations

- `admit({ node, input? })` pins a Node reference and atomically creates a Call and queued Round 0; it does not execute authored work. Success returns `{ id }` in a Result.
- Each `consume()` call runs an independent continuous loop. Claims, heartbeats, preparation, execution checkpoints and settlement use the Store's atomic guards. Source I/O and authored execution occur outside Store transactions.
- `resume(callId, roundOrder)` transactionally checks the addressed latest settled pause, all direct children and any schedule deadline. It returns true only after appending a successor; an existing ineligible target returns false, and a missing target returns a Round-target error.

Wait pauses leave the Call pending without timing registration. Schedule pauses atomically register Round-bound wakeup intent; the host's wakeup-intent storage/transport reads registered intents and delivers them through `resume`. The Engine Store contract writes intents but does not expose readback; `InMemoryStore.getWakeupIntents()` belongs only to the test fixture and is not a host API. Deadlines use the original accepted execution timestamp plus duration in milliseconds, not settlement time. Call pauses resolve child references outside transactions between parent-wide duplicate-key checks, then commit the entire child batch with parent settlement. Terminal child settlement and an eligible parent successor commit together.

Recovery rechecks expired latest claims on startup and internal cadence. It appends a replacement without overwriting old claim evidence. Pending saved execution is settled without authored replay; prepared work without a saved return is interrupted. Ordinary successors use the preceding pause's already-processed continuation and saved prepared input.

## Host setup

```ts
import { Engine } from '@gorchestra/engine'
import { NodeResolver } from '@gorchestra/nodes'
import type { Store } from '@gorchestra/engine'

abstract class HostEngine extends Engine {
	protected abstract publish(): Promise<void>
	protected abstract subscribe(onWork: () => void): Promise<() => void | Promise<void>>
}

declare const store: Store
const resolver = new NodeResolver({ sources: {} })
const configuration = {
	store,
	resolver,
	heartbeat: { intervalMs: 30_000, timeoutMs: 60_000 },
}

void configuration
void HostEngine
```

Heartbeat values must be positive and finite, with interval less than timeout. Hosts provide actual Sources, notification transport and Store adapters. The package exports the `Store` contract and `ClaimAuthorityError`; no concrete Store is exported. There is no public stop, status, cancellation, worker-count or clock API. Managed exit is internal; process lifecycle belongs to the host.

## Limits

The test fixture serializes same-process transactions, stages writes until commit and rolls back escaping failures. It is not cross-process durability or a persistent backend. Wakeup intent readback proves registration and guarded delivery, not autonomous reliable timer transport. Notifications are hints: postcommit publication failure does not undo work or authorize replay. Storage errors do not establish that a write failed to commit; authoritative readback remains necessary.

Store adapters throw the exported `ClaimAuthorityError` for protected-authority refusals and preserve the instance across transaction boundaries. Engine recognizes `instanceof ClaimAuthorityError`, not a mutable name or message; other escaping failures remain storage errors.

Expiry is logical fencing, not physical cancellation or effect rollback. Yielded callbacks allow heartbeats; blocking authored code can starve the event loop. Recovery reuses a still-live Store and does not guarantee exactly-once external effects. Production pub/sub, persistent adapters, physical supervision, scheduling transport and Consumer applications are excluded.

## Verification

From the repository root, run `pnpm --filter @gorchestra/engine test` and `pnpm exec tsc -b libs/engine --pretty false`. Owning-module tests exercise internal lifecycle and managed exit; integration tests use relative source imports within Engine and exercise its public operations with real Nodes, resolver and Store. Final repository gates and independent exact-candidate review remain separate from a package test pass.
