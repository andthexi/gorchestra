# Authoring Nodes

**Design status:** The contracts below are accepted for a future `libs/nodes` package, not working SDK usage. Illustrative fragments show agreed syntax only; no complete run/context signature, TypeScript generic surface, or compiled example is claimed.

## Node definition boundary

A Node definition has required input and output Pipes and a required authored `run` callback; domain `error` and `continuation` Pipes are optional capabilities. Without a continuation Pipe, the Node cannot return `wait` or `callChildren` and does not receive a normal resume. Explicitly supplying `v.eq(null)` is a stateless-continuation Pipe that enables suspension; omitting the Pipe disables it. An error Pipe separately enables domain-error outcomes. The definition members are immutable after construction. Definitions are reusable: per-execution input, continuation, child results and progress belong to the runtime host's invocation data, not mutable Node fields or shared closure state.

The static factory `Node.from(definition)` constructs a reusable Node; its constructor is private. The public instance method `nodeInstance.run(...)` delegates to the authored `run` callback supplied at construction; this is not a static `Node.run` method or an Engine orchestration entrypoint. Engine owns stage resolution, worker coordination, Invocation context construction, boundary processing and outcome application. Exact Engine access to immutable definition/composition metadata remains to be designed.

Execution may complete synchronously or asynchronously. The authored `run` receives processed input and, on resume when enabled, its processed continuation. It returns an allowed success, domain error, runtime failure, wait, or child-call outcome according to the Node's declared capabilities. `none` and `pending` are child-result lookup states, never Node outcomes. Runtime failure remains distinct from a domain error; domain errors require the Node's error capability, while framework/runtime failure does not.

Each applicable Pipe processes its raw boundary value once; a runtime may save the detached processed JSON and reuse it on resume/result reads without producer-pipe replay. Missing payloads enter their declared Pipe as `undefined`; the Pipe decides acceptance or defaulting. Accepted whole-value absence remains absence, distinct from explicit `null`. Nested `undefined` that survives a Pipe remains a known serialization/restoration deferral; see [future questions](FUTURE.md#nested-absence-in-serialized-values).

## Repeatable definition work versus effects

Chain input and return factories are synchronous, pure and repeat-safe. Given the same saved context and pinned code, they return equivalent raw child-input or final raw-return values. The child Node is supplied statically; these factories select neither a Node nor another definition. They do not perform business effects. External/business effects belong in authored `run`.

```ts
DocumentNode.step('review', ReviewNode, ({ initial }) => ({ document: initial.output })).returns(
	booleanPipe,
	({ steps }) => steps.get('review').output,
)
```

This is an agreed illustrative syntax, not a verified signature or a compile-tested sample. The step supplies a static Node and a required runtime input factory. Factory capture does not itself supply child input: the factory's returned value is the explicit child input. In AST conversion only, an omitted optional `input` Binding is represented by the framework adapter as `undefined`; this does not make the code-authored `.step` factory optional.

## Outcomes and error boundaries

A domain error is processed once by its originating Node's error Pipe. A chain stops on that error and later steps/final return do not run. An error-capable chain propagates the saved processed error unchanged; it must not apply the combined error Pipe a second time. Runtime failures remain failures and are not converted into domain errors. If author code invokes a child directly inside its own `run`, that author must explicitly translate the child's terminal result into its own Node outcome.

Successful outcomes expose processed values to later local steps. Factories read detached saved summaries; they do not re-run a producer's output Pipe. Input/output/error/continuation processing and outcome/result snapshots isolate author-owned mutable objects from canonical saved values.

## Author-facing isolation limits

Engine accepts a live Node at admission and again when processing its Execution ID. The caller must supply the same behavior-compatible definition across turns and restart; Engine does not establish or guarantee detection of definition equivalence.

The saved processed result alone does not authorize effect replay. A runtime host must treat ownership loss and uncertain persistence as insufficient evidence that code stopped or a return was absent; those facts do not authorize replay. The host/runtime contract defines durable execution and child-result/resource-limit policy; these are not Node definition APIs.
