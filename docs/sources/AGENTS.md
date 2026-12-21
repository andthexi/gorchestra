# Source provider documentation DOX

## Ownership

- This tree owns durable language and relationships for concrete providers of the shared Nodes `Source` boundary; the [Nodes context](../nodes/CONTEXT.md) owns the shared contract.
- Each provider README owns implemented usage; provider source owns exact signatures and runtime behavior.

## Work guidance

- Keep provider-specific language in the closest context and shared Source concepts in `docs/nodes/CONTEXT.md`; avoid duplicating package implementation details.
- Distinguish current implementation from accepted design. Link only existing paths and source-check implemented-status claims.

## Child DOX Index

- [`inmemory/AGENTS.md`](inmemory/AGENTS.md) — InMemorySource documentation contracts and index.
- [`inmemory/CONTEXT.md`](inmemory/CONTEXT.md) — InMemorySource catalog language and relationships; implemented usage is in [`@gorchestra/source-inmemory`](../../libs/sources/inmemory/README.md).
