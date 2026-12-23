# @gorchestra/nodes

Private ESM package for reusable, Package-exported Nodes and explicit Source acquisition.

## Status

The package exports `Node.from` (an inference convenience factory for Node instances with a TypeScript-private constructor), the abstract six-method `Source` base class, and `NodeResolver`. The factory infers authored Pipe and callback types; it is not a runtime construction gate. Node compiles supplied Pipes directly, allowing native compile errors to propagate, and validates values at its declared execution boundaries. Nodes defines its own `Result` type and has no dependency on `@gorchestra/core`. Sources provide Package, version, and Node metadata plus exact Node acquisition through asynchronous result values. `NodeResolver.resolve` selects a Source-owned version and pins the returned exact version; `load` uses that pin without reselecting. Its private cache holds only Nodes accepted by native `v.instanceOf(Node)` validation, keyed by Source, Package, exact version, and Node name. See the separate [`@gorchestra/source-inmemory` usage guide](../sources/inmemory/README.md) for a concrete provider.

The [domain context](../../docs/nodes/CONTEXT.md) and [ADRs](../../docs/nodes/adr/) record the accepted language and decisions. AST, Bindings, composite implementations, production Source loaders and Engine machinery are not provided by this package; concrete adapters live in separate packages.

## Usage

Create a Node from actual Valleyed Pipes. `Node.from` accepts `success`, `error`, `failure`, and the unified `pause` outcome when a continuation Pipe is declared. A pause carries its continuation once and nests untimed `wait`, `schedule` with positive finite duration in milliseconds, or a nonempty keyed `call` batch under `pause.type`. `execute` invokes the authored `run` callback; `settle` processes output/error/continuation through their owning Pipes. `getChildOutcome` returns a Result containing pending or committed terminal child outcomes, or a scoped operational error.

```ts
import { Node, NodeResolver } from '@gorchestra/nodes'
import type { ExecutionContext, RawNodeOutcome } from '@gorchestra/nodes'
import { InMemorySource } from '@gorchestra/source-inmemory'
import { v } from 'valleyed'

const addPrefix = Node.from({
	input: v.string(),
	output: v.string().pipe((value) => value.toUpperCase()),
	run: ({ getInput }) => ({ status: 'success', value: `hello ${getInput()}` }),
})

const continuation = v.string().pipe(Number)
const yielding = Node.from({
	output: v.undefined(),
	continuation,
	run: (context: ExecutionContext<undefined, typeof continuation>) =>
		context.getTurn().type === 'start'
			? { status: 'pause', continuation: '5', pause: { type: 'schedule', duration: 1_000 } }
			: { status: 'success', value: undefined },
})

const rawYield: RawNodeOutcome<ReturnType<typeof v.undefined>, undefined, typeof continuation> = {
	status: 'pause',
	continuation: '5',
	pause: { type: 'schedule', duration: 1_000 },
}

void rawYield

const source = new InMemorySource({
	greetings: {
		versions: {
			'1.0.0': {
				nodes: {
					addPrefix: { node: addPrefix },
					yielding: { node: yielding },
				},
			},
		},
	},
})
const resolver = new NodeResolver({ sources: { local: source } })
const selected = await resolver.resolve({
	source: 'local',
	package: 'greetings',
	node: 'addPrefix',
	selector: '1.0.0',
})
if (selected.status === 'failure') throw new Error(selected.error.code)

const prepared = selected.node.prepare({ getInput: () => 'there' })
if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Input preparation failed')

const raw = await selected.node.execute({
	getInput: () => prepared.input,
	getTurn: () => ({ type: 'start' }),
	getChildOutcome: async () => ({ ok: true, value: { status: 'pending' } }),
})
const result = selected.node.settle({ getOutput: () => raw })
```

`Source` defines `listPackages`, `getPackage`, `listVersions`, `getVersion`, `listNodes`, and `getNode`; each returns a Promise with a `SourceResult` carrying `success`, operation-specific `not-found`, or `failure`. Only `getVersion` interprets an optional selector. The resolver validates each result, acquires the Node at the selected exact version, and creates a caller-specific pinned reference. Pass that reference to `resolver.load` to acquire the same version without selection. Keep each source registry, resolver reference, Source result, catalog, and Node instance stable after handoff; the resolver validates but does not defensively copy them. `@gorchestra/nodes` defines the provider boundary; concrete adapters live in separate packages.

## Workspace conventions

- The package root is the sole public import surface; expose only implemented behavior and types used by public consumers or other modules.
- Valleyed is declared as `latest`; shared workspace overrides own the resolved version. No Ajv dependency or schema-export prerequisite belongs to the Nodes design.
- TypeScript includes source, module tests and the authored `vitest.config.ts` in one project. Root `tsconfig.json` owns declaration-only emit policy; project-reference builds write generated outputs into the package-local ignored `node_modules/.cache/tsc` and build metadata into `node_modules/.cache/tsbuildinfo`. Outputs are not package source, and package exports remain authored TypeScript. Core, Nodes and InMemorySource remain in the complete static/type/output graph.
- Multi-file functionality modules keep their implementation and behavior-focused tests together: `src/node/` owns the Node class, phase wrappers, outcome handling and associated runtime tests; `src/resolver/` owns resolution/acquisition and resolver integration tests; `src/protocol/` owns protocol validation and runtime tests. `src/index.ts` remains the public package facade. Internal Nodes tests import package-owned modules through relative source paths.
- Vitest runs module runtime tests, disables dotenv loading and follows the Core package's pool convention. Follow [project rules](../../docs/RULES.md) for authored type checking and runtime test policy; do not add dummy tests, skipped acceptance checks or `passWithNoTests` to hide a test gap.

## Verification

Run from the repository root:

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
pnpm lint
pnpm typecheck
pnpm test
pnpm format
pnpm fallow:check
pnpm fallow:audit --base e01559deab1b8fbaafef7c9a0a7f90e5a49d24fd
```

The repository declares the supported runtime and package manager. Ordinary TypeScript project checking enforces public and consumer-facing type contracts; package runtime tests cover Node phases, acquisition and API composition. Root lint/format and Fallow checks run against maintained source. Keep the authored `vitest.config.ts` in the checked project; declarations are build artifacts confined to package caches. For the approved Source PR runtime gate, Core runtime tests are excluded only from the local package runtime aggregate; complete shared static/build/dependency/security checks and repository-required exact-head CI remain required.
