# @gorchestra/nodes

Private ESM package for reusable, Package-exported Nodes and explicit Source acquisition.

## Status

The package exports `Node.from` (a factory for Node instances with a private constructor), the abstract `Source` base class, and `NodeResolver`. Source authors extend `Source` and implement `resolve` and `load`; the resolver loads Packages by exact version and returns pinned provenance for selected Nodes. Node authors supply typed definitions with actual Valleyed Pipes; `Node.from` compiles them directly, allowing native compile errors to propagate. The SDK validates runtime values at declared execution boundaries.

The [domain context](../../docs/nodes/CONTEXT.md) and [ADRs](../../docs/nodes/adr/) record the accepted language and decisions. AST, Bindings, composite implementations, discovery metadata, production Source adapters and Engine machinery are not provided by this package.

## Usage

Create a Node from actual Valleyed Pipes. `Node.from` accepts `success`, `error`, `failure`, and the unified `pause` outcome when a continuation Pipe is declared. A pause carries its continuation once and nests untimed `wait`, `schedule` with positive finite duration in milliseconds, or a nonempty keyed `call` batch under `pause.type`. `execute` invokes the authored `run` callback; `settle` processes output/error/continuation through their owning Pipes. `getChildOutcome` returns a Result containing pending or committed terminal child outcomes, or a scoped operational error.

```ts
import { Node, NodeResolver, Source } from '@gorchestra/nodes'
import type { ExecutionContext, RawNodeOutcome } from '@gorchestra/nodes'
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

class LocalSource extends Source {
	resolve() {
		return { status: 'success', version: '1.0.0' } as const
	}
	load(_packageId: string, version: string) {
		return { status: 'success', package: { version, nodes: { addPrefix, yielding } } } as const
	}
}

const source = new LocalSource()
const resolver = new NodeResolver({ sources: { local: source } })
const selected = await resolver.resolve({ source: 'local', package: 'greetings', node: 'addPrefix' })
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

`selected.reference` records the Source, Package, Node and selected version. Pass that pinned reference to `resolver.load` to request the exact Package version without reselecting it. Keep each source registry, resolver reference, Source result, and Package export map stable after handing it to the resolver; the resolver validates but does not defensively copy these values. A Source adapter is host-supplied; this package does not provide production loaders or installation of external Packages.

## Workspace conventions

- The package root is the sole public import surface; expose only implemented behavior and types used by public consumers or other modules.
- Valleyed is declared as `latest`; shared workspace overrides own the resolved version. No Ajv dependency or schema-export prerequisite belongs to the Nodes design.
- TypeScript includes source, module tests and the authored `vitest.config.ts` in one project. Project-reference builds write generated outputs into package-local ignored caches; outputs are not package source.
- Multi-file functionality modules keep their implementation and behavior-focused tests together: `src/node/`, `src/resolver/` (including resolver integration tests), and `src/protocol/`. `src/index.ts` remains the public package facade.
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
pnpm fallow:audit --base main
```

The repository declares the supported runtime and package manager. Ordinary TypeScript project checking enforces public and consumer-facing type contracts; package runtime tests cover Node phases, acquisition and public package-entry composition. Root lint/format and Fallow checks run against maintained source. Remove only obsolete compiler-emitted `vitest.config.js`, `vitest.config.d.ts` and `vitest.config.js.map` files; retain and typecheck the authored `vitest.config.ts`.
