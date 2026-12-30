# Nodes documentation DOX

## Ownership

- `CONTEXT.md` owns Nodes/Packages domain language and relationships.
- `adr/` owns qualifying Nodes decisions.
- [Package/module documentation](../../libs/nodes/README.md) owns implemented usage and contracts; this tree links to it rather than duplicating APIs.
- Concrete Source-provider concepts belong under [Sources](../sources/AGENTS.md).

## Local work

Read [context](CONTEXT.md) and affected [ADRs](adr/) before changing Nodes language. Use admit → prepare → execute → fulfill → attest; distinguish successful domain outcomes from lifecycle failures and raw evidence from normalized projections. Keep Node-owned validation distinct from host coordination, provider selection and Schema semantics. Reference preflight resolves version metadata without acquiring code; exact loading establishes Node existence/acquisition separately. Parent [documentation guidance](../AGENTS.md) owns shared documentation/ADR rules.
