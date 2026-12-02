# Node composition

**Design status:** Accepted composition behavior for future `libs/nodes`; not an implemented SDK. Node runtime contracts are defined here; durable checkpoint and persistence guarantees belong to consuming runtime hosts, not this package.

## Immutable ordered extension

`.step(id, node, inputFactory)` returns a new Node definition. It does not mutate its source. `id` is a nonblank string preserved exactly; duplicate IDs within one local chain throw `TypeError`. Nested chains have independent identifier scopes. The reusable child Node and synchronous, pure, repeat-safe input factory are both supplied at construction; the factory is not optional.

The supplied child `node` is static at definition construction. Its `inputFactory` runs only when preceding work succeeded and selects raw input for that child from the captured local context `{ initial, steps }`; it does not construct or select the child definition. `initial` exposes processed `{ input, output }`; `steps.get(id)` exposes the detached processed `{ input, output }` summary of a prior successful local step. The factory cannot observe current/future steps or another chain's private results. The returned value is the child's explicit raw input; no parent/prior value is implicitly forwarded when the AST input Binding is omitted. The child owns processing its own input. For AST conversion, the framework resolves the named `type` to a static Node at build time and supplies a factory that evaluates the optional parent-local Binding at runtime; when `input` is omitted, that adapter supplies `undefined`. The runtime host may save and reuse processed values; this does not define a Nodes storage contract.

## Public output and return declaration

A chain's public result is independent of execution order. Initially it is the processed result of the Node instance's initial authored `run`. Appending `.step` preserves the current public output selection and type; it does not automatically return the last child. `.returns(outputPipe, factory)` explicitly replaces the final value assembly and output contract. The synchronous factory reads `{ initial, steps }`, assembles a raw value, and the supplied output Pipe processes it into the public result.

For example, a chain can declare `.returns(booleanPipe, ({ steps }) => steps.get("review").output)` and then append `cleanup`. The finalizer must still wait for `cleanup` to succeed; the earlier return's declared scope does not gain a `cleanup` entry, and a later failure prevents public success.

The return factory captures its step visibility when `.returns` is declared. Immutable steps appended later still execute before finalization, and all work must succeed, but do not enlarge the inherited factory's `steps` view. Declaring a new `.returns` after an appended step can capture that step. A selected earlier value never ends execution early or overrides a later error/failure.

```ts
const reviewed = DocumentNode.step('review', ReviewNode, ({ initial }) => ({ document: initial.output }))
	.returns(booleanPipe, ({ steps }) => steps.get('review').output)
	.step('cleanup', CleanupNode, ({ steps }) => ({ decision: steps.get('review').output }))
```

The example illustrates that `cleanup` is still required after a return declaration and that its factory has its own prior-step context. It is not a complete or compile-verified API example.

## Nested work and error pipes

A child that is itself a chain is one outer step, not flattened. The outer chain waits for its full success and records only its processed input and public output; nested step summaries stay private. Outer and nested identifiers are independent.

Where an initial/child stage has an error Pipe, chain construction combines available pipes with `v.or([existingErrorPipe, child.error])`: retain the sole Pipe when only one exists, and create no combined error Pipe when neither exists. The source Node keeps its own original initial error Pipe; immutable extension does not replace it. The originating stage processes its raw error once with its own Pipe. The chain forwards that saved processed error unchanged and must not apply the combined Pipe again. No later stage or final return runs after domain error or runtime failure. This combined boundary is not a second validation of a saved error.

## Durable boundaries

The initial stage alone processes the enclosing chain input. Its processed input/output summary is reused; the enclosing framework must not run its input Pipe again. Each appended or nested stage processes its own explicit raw input at its own boundary. A runtime host must preserve stable stage identity, invocation/checkpoint rules and no-replay guarantees; those are host/runtime responsibilities, not a Nodes storage API.
