# ADR: Schema value contracts

- Date: 2026-12-22
- Recorded: 2026-12-22T02:01:55.121Z
- Status: Accepted for Node value boundaries; package documentation owns implementation qualification.

## Decision

Use reusable Schemas at the independent caller-admission, Node-preparation, Node-fulfillment and caller-attestation value boundaries. Successful results are authoritative projections, so later processing consumes that boundary's returned value without overwriting original input, raw execution or producer fulfillment. Validation rejection retains the native grouped path/message diagnostics, separately from lifecycle execution failures.

An omitted authored Schema remains undefined and forbids concrete data; an internal undefined-only value check enforces that rule. Missing and explicitly undefined payload fields are equivalent in processed results and may normalize through validation. Exact property presence belongs to separately retained raw evidence, rather than a second processed-result presence gate. This deliberately replaces processed-envelope presence preservation while retaining authoritative Schema outputs; the [package usage](../../../libs/nodes/README.md) owns implemented contracts and limits.
