# Libraries DOX

## Purpose

The `libs/` tree contains workspace packages that implement Gorchestra source surfaces.

## Ownership

- `libs/AGENTS.md` owns package-workspace contracts and the package Child DOX Index.
- Each package owns its local source, package manifest, tests, and package-local tool config.
- Root tooling owns repo-wide lint, typecheck, formatting, package manager, and project-reference orchestration.
- Root `.fallowrc.json` owns Fallow analysis for all workspace packages; packages do not maintain separate Fallow configs.

## Local Contracts

- Workspace packages may live at `libs/*` or `libs/*/*`; pnpm and root analysis discover both depths, while each TypeScript package is explicitly registered in root project references. Package references are not inherited; declare them only when that package's compiler graph needs them. Root owns shared declaration-only policy; each package owns its full input scope and isolated cache output/buildinfo.
- Package tests should be configured in the package, not in root Vitest config.
- Package source changes that alter durable domain language or decisions must be synchronized with relevant docs.

## Work Guidance

- Prefer package-local configs for package behavior and root configs for repo-wide orchestration.
- Keep package boundaries explicit through package manifests and TypeScript project references.
- Register each TypeScript package in root `tsconfig.json` and define its runtime test command in its manifest; root typechecking and recursive tests must cover every implementation package. Exception: `@gorchestra/types` is type-only, has no test command or runtime suite, and checks file-local type assertions with ordinary TypeScript.
- Include package TypeScript tool configs alongside source in the package's `tsconfig.json` so ordinary typechecking and typed ESLint share the same project.
- Do not add new packages without adding or updating the relevant child AGENTS.md entry.

## Verification

- From repo root, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm fallow:audit --base <target-ref>` after package source changes, using the intended comparison branch or commit. For `@gorchestra/types`, ordinary TypeScript checking is its contract check; it has no package runtime tests.
- Use package-specific verification from the nearest child AGENTS.md when available.

## Child DOX Index

- `libs/core/AGENTS.md` — the Core implementation package, documented in `docs/core`; ordinary TypeScript and InMemoryAdapter runtime tests.
- `libs/types/AGENTS.md` — private type-foundation package contract; ordinary TypeScript checks of file-local type assertions, with no runtime test suite.
- `libs/nodes/AGENTS.md` — the Nodes authoring and Source-acquisition package, documented in `docs/nodes`; runtime module tests and ordinary TypeScript checking.
- `libs/engine/AGENTS.md` — Engine Store/lifecycle package; same-process transactions, fenced checkpoints, continuous consumers, pause/resume, child joins and retained-history recovery.
- `libs/sources/AGENTS.md` — package contracts for concrete Source providers, including the [`@gorchestra/source-inmemory` package](sources/inmemory/README.md) and its [local guidance](sources/inmemory/AGENTS.md).
