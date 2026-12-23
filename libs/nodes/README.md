# @gorchestra/nodes

Private ESM package for reusable, Package-exported Nodes and explicit Source acquisition.

## Status

The package exports `Node.from` (a factory for Node instances with a private constructor), the abstract six-method `Source` contract, and `NodeResolver`. Sources provide Package, version, and Node metadata plus exact Node acquisition through asynchronous result values. `NodeResolver.resolve` selects a Source-owned version and pins the returned exact version; `load` uses that pin without reselecting. Its private cache holds only Nodes accepted by native `v.instanceOf(Node)` validation, keyed by Source, Package, exact version, and Node name. Node input, output, domain error, and continuation values use reusable Schemas from `@gorchestra/schema`, commonly composed with `language` from `@gorchestra/schema-language`. These Schemas validate without transforming values; the raw and processed payload types match, and validation failures retain grouped path/message details. Valleyed remains for protocol, child-request, and outcome-envelope validation. See the separate [`@gorchestra/source-inmemory` usage guide](../sources/inmemory/README.md) for a concrete provider; Engine machinery is excluded.

The [domain context](../../docs/nodes/CONTEXT.md) and [ADRs](../../docs/nodes/adr/) record the accepted language and decisions. AST, Bindings, composite implementations, production Source loaders and Engine machinery are not provided by this package; concrete providers live in separate packages.

The package exports `AnyNode` as an erased view for heterogeneous Source acquisition, resolver results, and provider catalogs. Assign any precise `Node.from` result directly to `AnyNode` without a caller-side cast; direct `Node.from` calls continue to infer their authored Schema contracts. Runtime acquisition and provider catalog checks retain Valleyed's native `v.instanceOf(Node)` admission, preserving Node identity and not invoking Node behavior.

Examples and tests reuse `s` from the shared language. The [Schema compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) records the generic framework contract. Core remains untouched.

## Usage

Create a Node from Schemas. `Node.from` accepts only `success`, `error`, `failure`, and the unified `pause` outcome when a continuation Schema is declared. A pause carries its continuation once and nests either a positive finite wait duration or a nonempty keyed child-request batch under `pause.type`. `run` preserves the authored raw outcome; `process` validates declared payloads without transforming them.

```ts
import { Node, NodeResolver } from '@gorchestra/nodes'
import type { ExecutionContext, RawNodeOutcome } from '@gorchestra/nodes'
import { InMemorySource } from '@gorchestra/source-inmemory'
import { s } from '@gorchestra/schema-language'

const addPrefix = Node.from({
	input: s.string(),
	output: s.string(),
	run: ({ getInput }) => ({ status: 'success', value: `hello ${getInput()}` }),
})

const continuation = s.string()
const yielding = Node.from({
	output: s.object({ value: s.string() }),
	continuation,
	run: (context: ExecutionContext<undefined, typeof continuation>) => {
		const turn = context.getTurn()
		return turn.type === 'start'
			? { status: 'pause', continuation: 'resume', pause: { type: 'wait', duration: 1 } }
			: { status: 'success', value: { value: turn.continuation } }
	},
})

const rawYield: RawNodeOutcome<ReturnType<typeof s.string>, undefined, typeof continuation> = {
	status: 'pause',
	continuation: 'resume',
	pause: { type: 'wait', duration: 1 },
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
const selected = await resolver.resolve({ source: 'local', package: 'greetings', node: 'addPrefix', selector: '1.0.0' })
if (selected.status === 'failure') throw new Error(selected.error.code)

const prepared = selected.node.prepare({ getInput: () => 'there' })
if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Input preparation failed')

const raw = await selected.node.run({
	getInput: () => prepared.input,
	getTurn: () => ({ type: 'start' }),
	getChildResult: async () => ({ status: 'none' }),
})
const result = selected.node.process({ getOutput: () => raw })
```

`@gorchestra/schema-language` exports `language` and its inferred precompiled `s` factory map. Reuse `s` for common contracts; `language` remains available for descriptions and restoration. The concrete Type catalog stays private.

`selected.reference` records the Source, Package, Node and selected version. Pass that pinned reference to `resolver.load` to acquire the exact Node without reselecting a version. Keep each source registry, resolver reference, Source result, provider catalog, and Node instance stable after handoff; the resolver validates and retains them rather than defensively copying. Production providers are separate packages; Nodes does not install external Packages.

## Workspace conventions

- The package root is the sole public import surface; expose only implemented behavior and types used by public consumers or other modules. `JSONCompatible` and `JSONPipe` remain public type contracts; internal validator-construction helpers are module-private.
- Valleyed is declared as `latest`; shared workspace overrides own the resolved version. Valleyed remains for protocol and outcome-envelope validation. No Ajv dependency or schema-export prerequisite belongs to the Nodes design.
- Root `tsconfig.json` owns declaration-only emit policy. Project-reference checking emits declarations only under `libs/nodes/node_modules/.cache/tsc`, with build metadata under `libs/nodes/node_modules/.cache/tsbuildinfo`; package exports remain authored TypeScript source. Core, Nodes and InMemorySource remain in the complete static/type/output graph.
- Functionality modules keep implementation and behavior-focused tests together: `src/node/`, `src/resolver/` (including integration tests), `src/source/`, and `src/protocol/`. `src/source/shared.ts` holds private acquisition/metadata pipes; `src/source/index.ts` owns the Source class and public metadata/result types. Internal tests import behavior helpers directly from `shared.ts`; `src/index.ts` remains the public package facade.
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
pnpm fallow:audit --base <recorded-main-sha>
```

The repository declares the supported runtime and package manager. Ordinary TypeScript project checking enforces public and consumer-facing type contracts; package runtime tests cover Node phases, acquisition and public package-entry composition. Root lint/format and Fallow checks run against maintained source. Generated declarations and build metadata remain under package-local caches; retain and typecheck authored `vitest.config.ts`.
