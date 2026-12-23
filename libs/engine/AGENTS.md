# Engine package DOX

## Ownership and status

- `libs/engine` is the private ESM `@gorchestra/engine` package for Engine-owned Calls, Rounds, Store contracts and execution lifecycle. The package exports abstract `Engine`, its configuration/requests, Store records/contracts and `ClaimAuthorityError`. Lifecycle responsibilities live in `src/engine/{admission,resumption,claims,execution,settlement,recovery,consumption}`; Engine is the composition layer.
- Engine implements admission, independent continuous consumers, Round-bound resume, wait/schedule/call settlement, atomic child admission/terminal parent joins and same-process expired-claim recovery over retained history. Hosts supply protected notification transport; no public stop/status API is provided.

## Local contracts

- Store owns atomic persistence boundaries and authoritative record timestamps; Engine owns lifecycle policy. See `src/types/index.ts` for records and the Store contract; `src/result.ts` owns Engine Result types.
- Consume the current Nodes public acquisition result types; Source fixtures implement metadata selection and exact `getNode` acquisition rather than the retired whole-Package `resolve`/`load` protocol.
- Nodes expose `prepare`, `execute` and `settle` over no-transform Schema value contracts. Engine lifecycle fixtures compose the shared Schema language; retained validation failures carry grouped `errors` with path/message arrays rather than Valleyed issue projections.
- Protected-authority refusals use privately branded `ClaimAuthorityError` from `src/claim-authority/index.ts`; do not classify backend failures by an error name or message. Preserve the refusal instance across the Store/Engine boundary.
- `InMemoryStore` is a private test fixture at `src/testing/in-memory-store`; it process-locally serializes transactions, stages writes until commit and rolls back on thrown/rejected callbacks. It is not exported or a production adapter.
- Use neighboring `index.test.ts` responsibility modules with real Store operations; keep end-to-end lifecycle coverage on public Engine operations. `src/testing/engine-harness.ts` assembles the same production utilities for test-owned lifecycle setup, never Engine private state. Include source, tests and `vitest.config.ts` in this package's TypeScript project; disable dotenv loading and use the repository's thread-pool convention.
- In lifecycle tests, guard unset target IDs before matching optional scan/load IDs; bind deferred stages to the actual attempt identity rather than an earlier empty scan.
- Child resolution runs outside transactions between duplicate checks; settlement/admission and terminal-child/parent successor writes commit atomically. Resumption owns eligibility checks and successor creation; recovery owns retained-history scanning and expiry reconciliation. Recovery settles pending saved execution without copying/replaying it and interrupts prepared work without a saved return.
- Store records and canonical Engine errors are owned by `src/types/index.ts`; checkpoints are JSON-compatible and cumulative public records remain self-contained. Engine Result unions are package-local. Keep history selection and reconciliation in recovery, successor eligibility and atomic parent joins in resumption, scoped child reads in settlement, and attempt result/drain behavior in consumption rather than duplicating lifecycle predicates.
- Use JavaScript `#` for private class state and behavior throughout the package; TypeScript-private constructors are the documented exception.
- Preserve the same-process boundary: autonomous timing transport, production pub/sub, physical supervision and Consumer applications are excluded.

## Verification

- Run `pnpm --filter @gorchestra/engine test` and `pnpm exec tsc -b libs/engine --pretty false` for the package, followed by the approved workspace gates at the integrated milestone.
