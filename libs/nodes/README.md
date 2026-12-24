# @gorchestra/nodes

Private ESM package for reusable, Package-exported Nodes and explicit Source acquisition.

## Status

The package exports `Node.from`, the abstract six-method `Source` base class, `NodeResolver`, and the erased `AnyNode` type for heterogeneous Source acquisition and provider catalogs. `Node.from` infers authored Schema and callback types while preserving precise inference; it does not add a runtime construction token or gate. A Node owns `prepare`, `execute` and `settle`; its authored callback remains `run`. The four Node value-contract Schemas may return transformed payloads: preparation forwards successful input values to `run`, and settlement forwards successful output, error, or continuation values. These retain the existing declared Schema value types and grouped validation errors. Valleyed validates Source results, protocols, child requests and outcome envelopes. `NodeResolver.resolve` selects a Source-owned version, acquires that exact Node and pins the selected version; `load` uses that pin without reselecting. Its private cache stores successful Nodes by Source, Package, exact version and Node name. See the separate [`@gorchestra/source-inmemory` usage guide](../sources/inmemory/README.md) for a concrete provider.

The [domain context](../../docs/nodes/CONTEXT.md) and [ADRs](../../docs/nodes/adr/) record accepted language and decisions. AST, Bindings, composite implementations and production Source loaders are outside this package; Engine owns host lifecycle and retained execution evidence.

## Usage

Create a Node from Schemas, usually the shared factories in `@gorchestra/schema-language`:

```ts
import { Node, NodeResolver } from '@gorchestra/nodes'
import type { ExecutionContext } from '@gorchestra/nodes'
import { InMemorySource } from '@gorchestra/source-inmemory'
import { s } from '@gorchestra/schema-language'

const greet = Node.from({
	input: s.string(),
	output: s.string(),
	run: ({ getInput }) => ({ status: 'success', value: `hello ${getInput()}` }),
})

const continuation = s.string()
const yielding = Node.from({
	output: s.string(),
	continuation,
	run: (context: ExecutionContext<undefined, typeof continuation>) => {
		const turn = context.getTurn()
		return turn.type === 'start'
			? { status: 'pause', continuation: 'resume', pause: { type: 'wait' } }
			: { status: 'success', value: turn.continuation }
	},
})

const source = new InMemorySource({
	greetings: { versions: { '1.0.0': { nodes: { greet: { node: greet }, yielding: { node: yielding } } } } },
})
const resolver = new NodeResolver({ sources: { local: source } })
const selected = await resolver.resolve({ source: 'local', package: 'greetings', node: 'greet', selector: '1.0.0' })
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

A continuation-capable Node may return a single `pause` outcome carrying its continuation and one nested variant: untimed `wait`, `schedule` with positive finite milliseconds, or keyed `call` with child requests. `getChildOutcome` returns a Result of pending or committed terminal child outcomes, or a scoped operational error. Raw and settled values retain the same Schema contract.

`@gorchestra/schema-language` exports `language` and its inferred precompiled `s` factory map. Reuse `s` for common contracts; `language` remains available for descriptions and restoration. The generic `@gorchestra/schema` package is independent of the common-language catalog.

`selected.reference` records the Source, Package, Node and selected version. Pass it to `resolver.load` to acquire the exact Node without repeating selection. Typed `resolve` and `load` calls require nonblank identifier strings but retain their exact values; they trust the reference object's shape and extra keys. Keep source registries, references, Source results, catalogs and Node instances stable after handoff; the resolver retains supplied values rather than defensively copying them. Source-result and unknown outcome-boundary protocol pipes remain in force.

## Workspace conventions

- The package root is the public import surface. Expose only established consumer contracts or values needed across modules; keep helper implementation file-local or inside its owning module.
- Valleyed is declared as `latest`; shared workspace overrides own its resolved version. No Ajv dependency or schema-export prerequisite belongs to the Nodes design.
- Root `tsconfig.json` owns declaration-only emit policy. Generated declaration output and build metadata stay within the package-local `node_modules/.cache` directories; package exports remain authored TypeScript.
- Functionality modules keep implementation and behavior-focused tests together: `src/node/`, `src/resolver/` (including integration tests), `src/source/`, and `src/protocol/`. `src/index.ts` is the public package facade. Internal package tests import owned modules through relative source paths.
- Vitest runs runtime tests, disables dotenv loading and uses the repository thread-pool convention. Follow [project rules](../../docs/RULES.md) for authored type checking, minimal exports and runtime test policy.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

Then run applicable root quality gates. Ordinary TypeScript project checking enforces authored and consumer-facing type contracts; runtime tests cover Node phases, validation, acquisition and package composition. Keep generated files in package caches, and do not hide failures with dummy tests, skipped checks, broad exclusions or `passWithNoTests`.
