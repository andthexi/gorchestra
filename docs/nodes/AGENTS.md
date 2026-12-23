# Nodes Documentation DOX

## Purpose

The `docs/nodes/` tree records accepted Nodes language, relationships and architectural decisions for `libs/nodes` (`@gorchestra/nodes`).

## Ownership

- `CONTEXT.md` owns Nodes domain terms and relationships.
- `adr/` owns individual qualifying architectural decisions; do not add an ADR README or decision inventory.
- The package README owns current implementation status and implemented usage; source owns exact API signatures and runtime behavior.

## Local Contracts

- Read [context](CONTEXT.md) and relevant individual [ADRs](adr/) before changing Nodes language or decisions.
- Keep context to stable language and relationships, not an implementation specification, task status or verification report.
- Record only hard-to-reverse, surprising decisions that result from genuine trade-offs. Keep each record concise and self-contained; acceptance is not implementation.
- Use the established `YYYY-MM-DD-HHMM-slug.md` filename convention. Do not duplicate API contracts or cite temporary plans and archives.
- Update relevant context and decision records when authorized changes alter Nodes language, responsibilities, relationships or decisions.

## Work Guidance

- Keep package status and usage in [`libs/nodes/README.md`](../../libs/nodes/README.md); link to source for exact contracts rather than copying implementation details here.
- Concrete Source-provider context and usage live under [`docs/sources/`](../sources/AGENTS.md) and in each provider package; the in-memory provider is [`@gorchestra/source-inmemory`](../../libs/sources/inmemory/README.md).
- Keep accepted design distinct from implemented behavior. Do not document behavior as implemented without source-backed evidence.

## Verification

- Check relative links and owned Markdown formatting.
- Do not alter `docs/core/` as part of Nodes documentation work.
