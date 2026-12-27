# Libraries DOX

## Purpose

The `libs/` tree contains workspace packages that implement Gorchestra source surfaces.

## Ownership

- `libs/AGENTS.md` owns package-workspace contracts and the package Child DOX Index.
- Each package owns its local source, package manifest, tests, and package-local tool config.
- Root tooling owns repo-wide lint, typecheck, formatting, package manager, declaration-only emit policy, and project-reference orchestration.
- Root `.fallowrc.json` owns Fallow analysis for all workspace packages; packages do not maintain separate Fallow configs.

## Local Contracts

- Workspace packages may live at `libs/*` or `libs/*/*`; pnpm and root analysis discover both depths, while each TypeScript package is explicitly registered in root project references. Package references are not inherited; declare them only when that package's compiler graph needs them. Root owns shared declaration-only policy; each package owns its full input scope and isolated cache output/buildinfo.
- Package tests should be configured in the package, not in root Vitest config.
- Package source changes that alter durable domain language or decisions must be synchronized with relevant docs.
- Apply [module-boundary and export rules](../docs/RULES.md#module-boundaries-and-exports) to every module in every non-Core library, including existing code. Preserve required public contracts and move genuinely shared implementation helpers behind their owning module; do not widen exports for tests or hypothetical callers.
- `libs/core` is deprecated and excluded from the retroactive cleanup. Do not edit it or `docs/core`; retain existing root quality-gate coverage unless separately changed by the operator.

## Work Guidance

- Prefer package-local configs for package behavior and root configs for repo-wide orchestration.
- Keep package boundaries explicit through package manifests and TypeScript project references.
- Register each TypeScript package in root `tsconfig.json` and define its runtime test command in its manifest; root typechecking and recursive tests must cover every implementation package.
- Include package TypeScript tool configs alongside source in the package's `tsconfig.json` so ordinary typechecking and typed ESLint share the same project.
- Each library owns distinct declaration output and build metadata under its own `node_modules/.cache`; keep outputs out of source and Git.
- Do not add new packages without adding or updating the relevant child AGENTS.md entry.

## Verification

- From repo root, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm fallow:audit --base <target-ref>` after package source changes, using the intended comparison branch or commit.
- Use package-specific verification from the nearest child AGENTS.md when available.

## Child DOX Index

- `libs/core/AGENTS.md` — the deprecated Core package, documented in `docs/core`; excluded from this cleanup, with existing quality-gate coverage retained.
- `libs/schema/AGENTS.md` — the generic author-authored Schema framework with authoritative validator outputs, documented in [Schema context](../docs/schema/CONTEXT.md); test with `pnpm --filter @gorchestra/schema test`.
- `libs/guarantee/AGENTS.md` — experimental domain/effect/Guarantee design (`@gorchestra/guarantee`), documented in its [package README](guarantee/README.md); test with `pnpm --filter @gorchestra/guarantee test`.
- `libs/schema-language/AGENTS.md` — higher-level shared Gorchestra Types and Rules (`@gorchestra/schema-language`), documented in its [package README](schema-language/README.md); test with `pnpm --filter @gorchestra/schema-language test`.
- `libs/nodes/AGENTS.md` — the Nodes authoring and shared Source-contract package, documented in `docs/nodes`; runtime module tests and ordinary TypeScript checking.
- `libs/engine/AGENTS.md` — Engine Store/lifecycle package; same-process transactions, fenced checkpoints, continuous consumers, pause/resume, child joins and retained-history recovery.
- `libs/sources/AGENTS.md` — package contracts for concrete Source providers, including [`@gorchestra/source-inmemory`](sources/inmemory/README.md) and its [local guidance](sources/inmemory/AGENTS.md).
