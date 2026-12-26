# Node

Node owns authored behavior, four optional value declarations, stateless phases and contract-aware child receiving. It consumes [schema-language](../../../schema-language/README.md) validators and the [Protocol](../protocol/README.md) boundary rather than defining validation Types/Rules or reference syntax.

## Authoring and phases

```ts
import { Node } from '@gorchestra/nodes'
import { s } from '@gorchestra/schema-language'

const greet = Node.from({
	input: s.string(),
	output: s.string(),
	run: ({ getInput }) => ({ status: 'success', value: `hello ${getInput()}` }),
})

const prepared = await greet.prepare('there')
if (prepared.status !== 'success') throw new Error('Input preparation failed')
const raw = await greet.execute({
	getInput: () => prepared.input,
	getTurn: () => ({ type: 'start' }),
	getChildOutcome: () => Promise.reject(new Error('No children were admitted')),
})
const settled = await greet.settle(raw)
```

`input`, `output`, `error` and `continuation` are optional Schema declarations; `run` is required. Getter-only properties return the exact supplied instances or undefined. `Node.from` infers supplied declarations and omitted fields without widening them from callback returns. Broad class defaults allow precise instances to cross acquisition boundaries as bare `Node`. The protected constructor permits derived behavior and raw unknown-error forwarding; ordinary `Node.from` authoring checks payloads against declarations.

Definitions are snapshotted at construction. Callers keep supplied Schemas stable after handoff; Node neither replaces nor freezes them.

- `prepare(input)` preserves zero arguments versus one explicit undefined argument. A supplied input declaration requires an argument before `validateAsync` is invoked.
- `execute(context)` invokes `run` once. The host supplies prepared input, an explicit start/resume turn and key-only canonical child lookup. Base execute supplies the authored adapter to every callback, including derived Nodes. Raw domain-error payloads are unknown.
- `settle(outcome)` admits the outcome envelope before invoking the applicable value validator. It takes raw data directly; it neither retrieves evidence nor replays run.

All phases return Promises and remain bound for detached calls. Node forwards the exact value/error-array returned by the applicable validator. Returned rejections become boundary-tagged Node validation failures; throws/rejections outside those validation results become phase execution failures.

## Presence and outcomes

An omitted declaration allows missing or own undefined payload only; concrete values, including null, are rejected without calling a validator. A supplied declaration requires the input argument or own outcome field even if its declared value type includes undefined or never.

Omitted output/error declarations still allow payloadless success/domain-error outcomes. Omitted continuation still allows pause and payloadless resume. Pauses are untimed `wait`, positive-finite-duration `schedule`, or keyed-child `call`.

Node retains submitted pause/request identities and input/selector presence rather than forwarding parser-manufactured fields. [Protocol](../protocol/README.md) owns detailed child/reference acceptance. Node's outcome admission owns status, failure-detail and pause-variant constraints.

## Child receiving

The host supplies `HostExecutionContext.getChildOutcome(key)` with canonical pending/terminal evidence or a scoped operation error. Authored `ExecutionContext` exposes only `getChildOutcome(contract, key)`. `OutcomeContract` is the receiving output/error Schema view; it is not a full NodeContract acquisition API.

Every read fetches evidence and performs fresh receiving validation. Pending/actual child failures and host operation errors pass through. Receiving field-presence or value rejection becomes a typed output/error receiving error. Successful reads use that invocation's validator output without mutating canonical evidence. Unexpected receiving exceptions reach `run` unchanged; uncaught exceptions retain execute's failure boundary.

There is no receiving cache, in-flight sharing, producer-validator replay or prepared-input replay. [Resolver acquisition caching](../resolver/README.md) is a separate concern.

## Host persistence integration

Node operates on decoded JavaScript values and does not serialize implicitly. The host encodes for Store and decodes before Node use; codec failures belong to that boundary. Node imposes no plain-JSON-only authoring/runtime gate. A supplied Schema does not establish encodability; [schema-language's codec documentation](../../../schema-language/README.md) owns supported values and encoding behavior.

## Tests

`index.test.ts` and `phases.test.ts` own Node variations, delegation and receiving constraints. `phases.integration.test.ts` covers the host-codec/Node boundary. Validator matrices remain with Schema/schema-language, and detailed child/reference matrices remain with Protocol.
