# Sources package DOX

## Ownership

- `libs/sources/` contains concrete provider packages implementing the Nodes `Source` contract.
- Each provider package owns its source, tests, manifest, and package-local tooling. Shared workspace and root quality gates remain governed by `libs/AGENTS.md`.
- The accepted shared Source language is recorded in [`docs/nodes/CONTEXT.md`](../../docs/nodes/CONTEXT.md); concrete provider language and usage belong in the provider's context and README.

## Work guidance

- Keep provider behavior within the accepted Source contract; expose only implemented package behavior.
- Register TypeScript packages in root `tsconfig.json`; package-level references are not inherited and should exist only when needed for that compiler graph. Include package-local Vitest config in the package TypeScript project.

## Child DOX Index

- [`inmemory/AGENTS.md`](inmemory/AGENTS.md) and [`inmemory/README.md`](inmemory/README.md) — the `@gorchestra/source-inmemory` package guidance and implemented usage.
