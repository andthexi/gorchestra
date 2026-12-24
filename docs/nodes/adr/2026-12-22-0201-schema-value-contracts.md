# ADR: Schema value contracts

- Date: 2026-12-22
- Recorded: 2026-12-22T02:01:55.121Z
- Status: Accepted and implemented for Node input, output, domain-error, and continuation values.

## Decision

Use reusable Schemas for the four Node value contracts. A successful Schema result is the authoritative payload value and may transform the submitted value; Node phases forward it at preparation, output settlement, domain-error settlement, or continuation settlement using the existing declared schema value type. The generic framework does not insert defaults, coercions, stripping, or transformations itself. Node validation failures retain grouped `ValidationError[]` details at those boundaries. Capability is determined by whether the corresponding Schema is declared, even when it accepts `undefined`.

This supersedes the earlier submitted-value-preservation restriction for the four Node value contracts. Valleyed remains responsible for excluded reference, child-request, acquisition, envelope, pause, and protocol validation.
