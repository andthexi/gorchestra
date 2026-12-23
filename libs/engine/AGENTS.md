# Engine package DOX

## Ownership and status

- `libs/engine` is the private ESM `@gorchestra/engine` package for Engine-owned Calls, Rounds, Store contracts and execution lifecycle. The package exports abstract `Engine`, its configuration/requests, Store records/contracts and `InMemoryStore`.
- Engine implements admission, independent continuous consumers, Round-bound resume, wait/schedule/call settlement, atomic child admission/terminal parent joins and same-process expired-claim recovery over retained history. Hosts supply protected notification transport; no public stop/status API is provided.

## Local contracts

- Store owns atomic persistence boundaries and authoritative record timestamps; Engine owns lifecycle policy. See `src/store/index.ts` for the operation contract.
- Consume the current Nodes public acquisition result types; Source fixtures implement metadata selection and exact `getNode` acquisition rather than the retired whole-Package `resolve`/`load` protocol.
- Protected-authority refusals use the shared, privately branded `StoreRefusalError`; do not classify backend failures by an error name or message. Preserve the refusal instance across the Store/Engine boundary.
- `InMemoryStore` is process-local, transactionally serializes its shared memory state, keeps writes staged until commit and rolls back on thrown/rejected callbacks. It does not provide cross-process durability or persistent-backend guarantees.
- Use neighboring `index.test.ts` modules with real Store operations. Include source, tests and `vitest.config.ts` in this package's TypeScript project; disable dotenv loading and use the repository's thread-pool convention.
- In lifecycle tests, guard unset target IDs before matching optional scan/load IDs; bind deferred stages to the actual attempt identity rather than an earlier empty scan.
- Child resolution runs outside transactions between duplicate checks; settlement/admission and terminal-child/parent successor writes commit atomically. Recovery settles pending saved execution without copying/replaying it and interrupts prepared work without a saved return.
- Store owns the canonical Engine error and JSON-compatible checkpoint types; keep cumulative public records self-contained. Keep history selection, scoped child reads and consumer-attempt outcomes at their owning boundaries rather than duplicating lifecycle predicates.
- Preserve the same-process boundary: autonomous timing transport, production pub/sub, physical supervision and Consumer applications are excluded.

## Verification

- Run `pnpm --filter @gorchestra/engine test` and `pnpm exec tsc -b libs/engine --pretty false` for the package, followed by the approved workspace gates at the integrated milestone.
