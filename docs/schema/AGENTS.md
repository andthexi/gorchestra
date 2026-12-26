# Schema Documentation DOX

## Purpose and ownership

- `docs/schema/` documents Schema as a reusable authoring, validation, and reconstruction building block. Keep higher-level packages and consumer catalogs out of this subtree.
- `CONTEXT.md` owns Schema's language and relationships, including explicit primitive/composite Type binding policies and guarantee knowledge: output compatibility, trusted authored proofs, finite domains, acceptance, execution modes and the framework boundary. Source and the package README own implementation details, public API usage and integration status.
- `adr/` owns qualifying Schema decisions; [unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records direct-validator authoring, framework-owned Use binding and Schema composition, authoritative outputs, and the explicit generic authoring-signature tradeoff.

## Local contracts

- Keep context to stable terms and relationships, not API signatures, implementation specifications, task status or verification reports.
- Do not duplicate detailed contracts already owned by source or package READMEs.

## Verification

- Check local links and Markdown formatting after documentation changes.
