# Schema Documentation DOX

## Purpose and ownership

- `docs/schema/` documents Schema as a reusable authoring, validation, and reconstruction building block. Keep higher-level packages and consumer catalogs out of this subtree.
- `CONTEXT.md` owns Schema's building-block language, dependency relationships, and the meaning of authored output compatibility. The [package README](../../libs/schema/README.md) owns implemented API usage and behavior.
- `adr/` owns qualifying Schema decisions; [unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records direct-validator authoring, framework-owned Use binding and Schema composition, authoritative outputs, and the explicit generic authoring-signature tradeoff.

## Local contracts

- Follow [documentation ownership](../RULES.md#documentation-ownership); link to the owning package sections for behavior and API details rather than restating them.

## Verification

- Check local links and Markdown formatting after documentation changes.
