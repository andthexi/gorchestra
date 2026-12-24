# ADR: Schema value contracts

- Date: 2026-12-22
- Recorded: 2026-12-22T02:01:55.121Z
- Status: Accepted and implemented for Node input, output, domain-error, and continuation values.

## Decision

Use reusable validation-only Schemas for the four Node value contracts. Successful validation preserves the submitted value; Schemas do not apply defaults, coercions, stripping, or executable transformations. Raw and processed payloads have the same schema value type. Node validation failures retain grouped `ValidationError[]` details at the input, output, error, and continuation phases. Capability is determined by whether the corresponding Schema is declared, even when it accepts `undefined`.

Valleyed remains responsible for excluded reference, child-request, acquisition, envelope, pause, and protocol validation. This decision supersedes [Executable Pipe contracts](2026-12-15-0108-executable-pipe-contracts.md) only for those four Node value contracts.
