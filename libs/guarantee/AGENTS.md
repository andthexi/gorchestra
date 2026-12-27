# Guarantee design package

## Ownership

- This package owns the experimental set-theoretic guarantee building blocks copied from the isolated Schema prototype. [README.md](README.md) owns implemented contracts and usage; [rules.md](rules.md) owns package-local variant behavior.
- Keep this package independent of Schema, schema-language, Nodes and Engine. Do not replace active guarantees or migrate consumers during extraction.
- `src/index.ts` owns the public facade. Its companion test checks wiring only; owning implementation files retain their guarded unit tests.
- `order.ts` owns ordering types; Bound owns direction-neutral endpoint data; Interval owns endpoint roles and interval operations; Domain owns interval unions and collective inclusion.
- DomainEffect owns authored directional safe bounds and delegates variant-provided behavior. Guarantee owns immutable effect composition, canonical ordering-context admission and compatibility proof. Neither executes validators.
- Keep dependencies directed: Order → Bound → Interval → Domain → DomainEffect → Guarantee. Guarantee may also use Domain and Interval directly for orchestration.
- Interval and Domain trust higher-level ordering compatibility; do not add lower-layer ordering-identity assertions or guess proofs for unresolved gaps.
- Unknown knowledge is not an empty domain. A failed comparison between safe summaries means not proved, not an actual failing-output witness.
- The copied implementation remains scalar/ordered-domain based. Structural collection domains, generalized carrier contexts, transformer analysis and Schema binding are not implemented by this extraction.
- Preserve the original ignored prototype and its ignore file. Changes to this package do not authorize edits to that prototype or other packages.

## Verification

- From repo root: `pnpm --filter @gorchestra/guarantee test`.
- Scoped checks: `pnpm exec tsc --project libs/guarantee/tsconfig.json --noEmit --composite false --incremental false`, `pnpm exec eslint libs/guarantee`, and `pnpm exec prettier --check libs/guarantee`.
- Root project references, recursive tests and repository-wide quality commands must include this package. Generated declarations and build metadata stay under its own `node_modules/.cache`.
