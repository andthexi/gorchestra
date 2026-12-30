# @gorchestra/nodes

Private ESM package for authored executable Nodes and explicit Source acquisition.

## Module documentation

Each functionality owns its implemented usage and contracts:

- [Nodes](src/nodes/index.ts) — Node authoring, phases and NodeContract.
- [Lifecycle contexts](src/nodes/context.ts) — stage results, execution input and the authored RunContext.
- [Resolution](src/resolution/index.ts) — Source result admission, selection, exact loading and acquisition caching.
- [Shared types](src/types.ts) — references and validation diagnostics; [Node types](src/nodes/types.ts) own contract descriptions, requests and child lookup; [outcomes](src/nodes/outcomes.ts) own domain outcomes and lifecycle failures.

The public import surface is `@gorchestra/nodes`. Consumers use the concrete [schema language](../schema-language/README.md) for validation and a [Source provider](../sources/inmemory/README.md) for acquisition. The [Nodes context](../../docs/nodes/CONTEXT.md) owns domain language and relationships.

NodeContract supplies reference-Schema, description restoration and synchronous request-building APIs. Its resolver-bound Schema uses the description tag `node-contract`, distinct from schema-language's shape-only `node` and `pinnedNode` factories; catalog restoration alone does not rebuild its resolver binding. Node supplies the five stateless lifecycle methods below. Engine coordination/persistence, committed child-result retrieval and Sequence/Bindings remain separate work.

## Resolution and loading

`NodeResolver.resolve()` validates a free or pinned reference and checks Source version metadata. Free references supply their selector; pins supply their exact version and reject a different returned version as an acquisition failure. Success returns only the pinned reference, without acquiring or caching executable code.

`NodeResolver.load()` acquires the named Node at an exact pin without version selection. Successful acquisitions are cached by Source, Package, version and Node name; identical in-flight loads share acquisition. NodeContract's reference Schema uses resolution, so its preflight establishes version metadata, not Node existence or successful acquisition. Those checks remain at loading; declaration compatibility is not checked by either operation.

## Lifecycle contexts

The lifecycle is **admit → prepare → execute → fulfill → attest**. Every method returns a Promise. The host invokes the next method only after the preceding method returns a non-failure result; Node does not advance the lifecycle itself. Success, domain error and pause are domain outcomes, not lifecycle failures. A fulfilled pause suspends and does not enter terminal attestation.

Each context retains `resolver` and the original `request`, then adds successful preceding results:

| Method    | Additional context fields                         | Boundary                                                                                                                     |
| --------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `admit`   | None                                              | Restore the optional caller contract and validate its input; no contract means raw-input passthrough.                        |
| `prepare` | `admit`                                           | Validate the authoritative admitted input through the Node's own input Schema.                                               |
| `execute` | `admit`, `prepare`, `turn`, `getChildOutcome`     | Invoke authored `run` using established prepared input and explicit turn/lookup services.                                    |
| `fulfill` | `admit`, `prepare`, `execute`                     | Validate/project the raw domain outcome through the Node's own output/error/continuation Schemas.                            |
| `attest`  | `admit`, `prepare`, `execute`, terminal `fulfill` | Validate/project the fulfilled success/domain error through the caller contract; no contract preserves the fulfilled result. |

Caller admission and Node preparation are independent value boundaries. Their successful projections remain distinct from the original request input. Likewise, raw execution, Node fulfillment and caller attestation remain distinct evidence. Reprocessing fulfillment or attestation must not replay `run` or overwrite the earlier values. Host recovery must reuse committed results rather than replaying transformations.

## Optional Schemas and normalized results

An omitted authored Schema stays undefined. At a value boundary, an omitted channel accepts only undefined and rejects concrete data, including null, using the catalog's [Undefined value validator](../schema-language/README.md#types-and-rules). Omitted output/error/continuation does not disable success, domain error or pause/resume.

Processed results treat a missing payload field and an explicitly undefined field as equivalent; validation may materialize an undefined field. A supplied Schema accepting undefined may therefore validate a missing payload. No separate processed-result property-presence gate is selected. Outer outcome Object validation projects declared fields and may discard undeclared envelope fields; strict rejection of those extra fields is not required. This does not relax payload-value validation or reference identity. Original raw request/outcome evidence remains separate and should be encoded losslessly by the host; see the [codec boundary](../schema-language/README.md#codecs).

Attestation results have erased payload types because serialized caller-contract descriptions do not recover concrete TypeScript generics. They must not be typed as the producer Node's output/error Schemas after a caller projection.

## Authored run context

`RunContext` is derived from `ExecuteContext`, not the reverse. `getInput()` reads `prepare.input`; `getTurn()` returns the direct `turn` value; and `getChildOutcome()` delegates to the supplied lookup while preserving its receiver and result. Raw request data, the resolver and preceding-stage records are not exposed through this view. The lookup signature is independent of both contexts.

```ts
import { Node } from '@gorchestra/nodes'
import { s } from '@gorchestra/schema-language'

const echo = Node.from({
	input: s.string(),
	output: s.string(),
	run: (context) => ({ status: 'success', value: context.getInput() }),
})
```

## Current limits

Lifecycle methods are bound once in the Node constructor and support detached calls. Host transitions, claim/concurrency guards and persistence/recovery are not implemented by these wrappers.

## Verification

```sh
pnpm --filter @gorchestra/nodes test
pnpm exec tsc -b libs/nodes --pretty false
```

See [agent guidance](AGENTS.md) for local work and [project rules](../../docs/RULES.md) for shared conventions.
