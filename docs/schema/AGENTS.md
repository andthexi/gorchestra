# Schema Documentation DOX

## Purpose and ownership

- `docs/schema/` documents the generic validation framework and separate Gorchestra common-language package.
- `CONTEXT.md` owns their domain boundary and relationship; source and package READMEs own implementation details and status.
- Nodes value-contract decisions live in the individual [Nodes ADRs](../nodes/adr/).
- `adr/` owns qualifying Schema decisions; [unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records direct-validator authoring, framework-owned Schema construction, and the explicit generic authoring-signature tradeoff.

## Local contracts

- `libs/schema-language` is the separate shared Gorchestra Type/Rule catalog; its `Language` also owns the explicitly keyed `json` and `devalue` codecs used by its consumers. The framework itself bundles neither codecs nor serializers.
- Keep context to stable terms and relationships, not API signatures, implementation specifications, task status or verification reports.
- Do not duplicate detailed contracts already owned by source or package READMEs.

## Verification

- Check local links and Markdown formatting after documentation changes.
