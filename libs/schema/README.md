# Schema

`@gorchestra/schema` is a reusable building block for authored validation languages. Define Arguments, Rules, and Types; assemble a Language into typed factories; execute Uses and Schemas; and describe or restore authored contracts through that Language. The framework supplies no concrete Type, Rule, or Codec catalog and adds no implicit value transformations. Successful validator outputs are authoritative and may differ from submitted values.

The public surface is [`src/index.ts`](src/index.ts). See the [framework context](../../docs/schema/CONTEXT.md), [guarantee knowledge](../../docs/schema/CONTEXT.md#guarantee-knowledge), [consumer-facade tests](src/index.test.ts), and [nested-language tests](src/languages.test.ts).

## Authoring

- `Validator<Value, Args, Async, Subject = unknown>` owns a validation compiler, declared capability and optional typed Guarantee definition. Its `compile(...args)` returns a `ValidatorFn<Value, Async>`, not an executable Use or Schema.
- `Rule<Authoring>` declares Arguments and a compiler. `rule.use(name)` returns the complete authoring function that binds those arguments into a named `Use`.
- `Type<Authoring>` extends Rule with a compatible Rule-definition registry derived from the returned Schema's factory signatures. `type.use(name)` returns an authoring function that creates a `Schema` with those Rule factories available for chaining.
- `Language.from({ types, codecs }).compile()` exposes the registered Type factories. Both maps are explicit, including an empty `codecs: {}` map. Type registry keys name base Schemas; each Type's Rule registry keys name its available Uses.

Rule and Type definitions require `arguments` and `async`, including `arguments: []` and `async: false` for a synchronous, argument-free definition. Their authored `compile` callbacks return validation functions, not Schema wrappers. `UseFactory`, `SchemaFactory`, and `TypeAuthoring` support explicit authoring signatures; arbitrary generic signatures are preserved through direct factories and Language factories. The [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) explains this tradeoff.

```ts
import { Argument, Language, Rule, Type, type TypeAuthoring, type UseFactory } from '@gorchestra/schema'

const append = Rule.from<UseFactory<string, [suffix: string], false>>({
	arguments: [Argument.string()],
	async: false,
	compile: (suffix) => (value, ctx) =>
		typeof value === 'string'
			? ctx.valid(value + suffix)
			: ctx.invalid([{ path: [], messages: ['Expected text'] }]),
})

const text = Type.from<TypeAuthoring<string, [], false, { append: typeof append }>>({
	arguments: [],
	async: false,
	compile: () => (value, ctx) =>
		typeof value === 'string' ? ctx.valid(value.trim()) : ctx.invalid([{ path: [], messages: ['Expected text'] }]),
	rules: { append },
})

const language = Language.from({ types: { text }, codecs: {} })
const schema = language.compile().text().append('!').metadata({ label: 'Greeting' })

schema.assert(' hello ') // 'hello!'
await language.restore(schema.describe()).assertAsync(' hello ') // 'hello!'
```

For lower-level binding, `Use.from({ type, validator, arguments, ...metadata })` takes bound `ArgumentValue` instances. `Schema.from` accepts the same definition with an optional `availableUses` factory registry. These factories keep construction and validator compilation synchronous; value validation happens only through execution calls.

## Execution and composition

`Use<Value, Async, Subject = never>` implements `Runnable<Value, Async>` and owns validation, assertion and guarantee entrypoints. Schema extends Use: inherited execution dispatches through its complete-chain `compile()` and aggregate `async` capability.

- `validate(value)` returns an immediate result only when capability is known to be `false`; TypeScript does not expose it for `true` or indeterminate `boolean` capability.
- `validateAsync(value)` always returns a Promise and supports synchronous or asynchronous contracts.
- `assert(value)` returns the authoritative output or throws the returned `ValidationError`; `assertAsync(value)` provides the same contract asynchronously.
- Results are `{ valid: true, value }` or `{ valid: false, error: ValidationError }`. Path entries are available under `result.error.errors`, with each entry containing `path` and `messages`. Thrown validator exceptions and rejected promises remain distinct from returned validation failures.

Schema validates its base first; base failure skips attached Uses. Otherwise each Use receives the latest successful output in authored order. A failed Use contributes errors without replacing that output or skipping later Uses. Errors merge by path in order; an empty error list still represents failure.

Schema owns chaining, not Use. Schema factories return `SchemaChain<Value, Factories, Async, Subject = Acceptance<unknown>>`, combining the Schema with its remaining fluent methods. Generated methods and `schema.chain(name, use)` return immutable branches with the selected name removed from availability, both statically and at runtime. Direct attachment rejects unavailable, repeated, or mismatched names; factory names cannot collide with Schema members. A complete Schema can itself be attached as a Use.

Definition metadata and authored metadata are separate. Apply `.metadata(...)` to a bound Use before attachment to annotate that Use; `schema.metadata(...)` annotates the parent Schema and preserves its chain. Copies do not consume availability on the original branch.

## Explicit asynchronous capability

A Use takes capability from its validator's declaration. Schema combines its base capability with attached Uses: `true` wins, both `false` remain `false`, and otherwise capability is indeterminate. Available but unapplied async factories do not promote a Schema. Neither Arguments nor their supplied values automatically contribute capability, including child Schemas in lists or records.

Declare asynchronous work explicitly and keep the authoring signature consistent with that declaration. A validator that may execute async children must account for that work; merely accepting a child Schema does not establish parent capability. Runtime guards refuse known async synchronous execution before invoking validators and reject undeclared thenables without retrying callbacks.

`Type.composite<Authoring>(definition, capability)` supports author-declared bound capability without a custom Type subclass. It accepts the same definition as `Type.from`; the callback receives the supplied construction arguments and returns the complete bound Validator capability, accounting for both the validator's own work and any child execution. The definition's `async` remains its own declaration. The framework does not inspect Arguments or infer child capability. Fixed and composite Types share Schema assembly and Rule factories; metadata copies and Language reconstruction preserve the composite binding policy.

```ts
import { Argument, Type, type Schema, type SchemaChain } from '@gorchestra/schema'

type Delegating = <Async extends boolean>(
	child: Schema<string, Record<never, never>, Async>,
) => SchemaChain<string, Record<never, never>, Async>

const delegate = Type.composite<Delegating>(
	{
		arguments: [Argument.schema<string, boolean>()],
		async: false,
		compile: (child) => (value, ctx) => ctx.run(child, value),
	},
	(child) => child.async,
)
```

`delegate.use(name)` preserves the child's declared sync, async, or indeterminate capability in its returned Schema. The capability callback runs when arguments are bound, before validator compilation—not during Type construction, metadata copying, or description. Callback failures propagate without compiling or executing the bound validator.

Authored validators receive a `ValidationContext`. Use `ctx.run(child, value)` to execute child contracts in the selected mode and `ctx.map(result, apply)` to preserve immediate synchronous execution or await asynchronous results. `ctx.valid(value)` creates success; `ctx.invalid(errors)` merges path errors into a ValidationError. Composite authors own child traversal and path prefixes; the context does not provide a separate result-collector API.

## Standalone guarantee knowledge

`Guarantee` is the public authored proof primitive. `Guarantee.compare(compile)` retains the complete compiler signature; binding its arguments returns the author's proof behavior. `Guarantee.finite(domain)` binds provided construction arguments into an authored exhaustive output domain and returns a proof accepting required-side admission.

```ts
import { ExecutionContext, Guarantee, type Acceptance } from '@gorchestra/schema'

const minimum = Guarantee.compare((required: number) => (provided: number) => provided >= required)
const compareMinimum = minimum.compile(10)
compareMinimum(20) // true
compareMinimum(5) // false

const literal = Guarantee.finite((value: number) => [value])
const proof = literal.compile(42)
proof((value) => value >= 10, new ExecutionContext(false)) // true
proof((value) => value >= 100, new ExecutionContext(false)) // false

const accepts: Acceptance<number> = (value, ctx) => ctx.execute(true, () => Promise.resolve(value >= 10))
await proof(accepts, new ExecutionContext(true)) // true
```

`Acceptance<Value>` receives the value and selected ExecutionContext. Plain synchronous callbacks remain compatible. `ProofFn<Subject>` describes a mode-aware bound proof; `ProofCompiler<Args, Subject>` describes its argument-binding compiler. These types are exported for authored contracts without requiring consumers to import internal modules.

Finite proof compilation captures the domain once. Checks run sequentially, preserving identity, order, duplicates and sparse positions; they stop before reading later values on a result other than literal true. An explicitly empty domain succeeds without calling acceptance. Author-owned exhaustive knowledge is trusted, not inferred from validator code or types; unknown knowledge is not an empty domain. The [context](../../docs/schema/CONTEXT.md#guarantee-knowledge) explains output compatibility and these knowledge boundaries.

ProofFn requires the selected ExecutionContext. `ExecutionContext.execute(async, thunk)` admits declared work before invocation: calling `proof(accepts, new ExecutionContext(false))` in the example rejects before the async thunk runs or creates its Promise. Async mode permits boolean or awaitable proof results; a bare finite proof need not always return a Promise. Exceptions and rejected Promises propagate without retries, and truthy non-boolean results are not success.

The public Validator can own an optional Guarantee definition. Public Rule/Type definitions accept optional acceptance-compatible Guarantee knowledge and retain it through metadata and primitive/composite Type binding. Use/Schema bind that knowledge once and expose `guarantees` and `guaranteeAsync` for compatible provided handles. No automatic Schema matching, provided-chain proof composition, symbolic transformation analysis or Guarantee reconstruction is supplied by the primitive. Direct comparison subjects are author-defined knowledge, not framework-inferred output summaries.

### Validator-owned definitions

The optional third Validator constructor argument is a Guarantee with the same construction arguments as its validation compiler. The fourth generic parameter chooses the proof subject independently of the validated value. The read-only `guarantee` getter returns the original definition, not a bound proof; constructing the Validator or calling its validation `compile` does not compile or execute that definition.

```ts
import { ExecutionContext, Guarantee, Validator, type Acceptance } from '@gorchestra/schema'

const literal = new Validator<number, [value: number], false, Acceptance<number>>(
	(value) => (_input, ctx) => ctx.valid(value),
	false,
	Guarantee.finite((value) => [value]),
)

const proof = literal.guarantee?.compile(42)
proof?.((value) => value >= 10, new ExecutionContext(false)) // true
const validate = literal.compile(42)
```

Omitting the Guarantee preserves the original two-argument constructor and yields an undefined getter. Its identity and argument arity are retained, including omission versus explicitly supplied undefined. Validator.async still describes value validation: an async Validator may own synchronously usable output knowledge without executing its validator.

Normal Use/Schema construction compiles optional knowledge once with the same exact supplied arguments as validation. Validator.guarantee returns the definition; bound Use/Schema proofs remain private, exposed only through guarantees and guaranteeAsync comparison methods. Metadata copies preserve it without recompilation, and descriptions omit it. Handles retain arbitrary proof subjects for validation; comparison accepts provided handles whose subject can receive Acceptance<unknown>.

### Rule and Type definition knowledge

RuleDefinition and TypeDefinition accept an optional Guarantee whose argument tuple comes from the complete authoring signature. Its subject is required-side Acceptance<unknown>, so definitions can supply reusable output knowledge without another independent proof-subject or Rule-registry generic. Metadata copies retain the same definition; descriptions and recipes omit executable knowledge. Type.composite forwards it to each newly constructed bound Validator while retaining author-declared validation capability.

```ts
import {
	Argument,
	ExecutionContext,
	Guarantee,
	Rule,
	Type,
	type SchemaFactory,
	type UseFactory,
} from '@gorchestra/schema'

const replace = Rule.from<UseFactory<string, [value: string], false>>({
	arguments: [Argument.string()],
	async: false,
	compile: (value) => (_input, ctx) => ctx.valid(value),
	guarantee: Guarantee.finite((value) => [value]),
})

const literal = Type.from<SchemaFactory<string, [value: string], false>>({
	arguments: [Argument.string()],
	async: false,
	compile: (value) => (_input, ctx) => ctx.valid(value),
	guarantee: Guarantee.finite((value) => [value]),
})

const copy = literal.metadata({ label: 'Literal' })
copy.guarantee === literal.guarantee // true
copy.guarantee?.compile('hey')((value) => value === 'hey', new ExecutionContext(false)) // true
replace.use('replace')('hey').assert('ignored') // 'hey'
```

These finite domains are exhaustive because the validators always return their bound value. A minimum/maximum filter does not, by itself, have a singleton output domain. Normal .use authoring binds validation and optional proof knowledge; construction and reconstruction may compile knowledge but do not execute proofs or value validators. General transformed-domain and symbolic composition remain unsupported.

### Comparing bound contracts

`required.guarantees(provided)` returns an immediate boolean only for known-sync required capability. It checks required.async before invoking any proof or validator. `await required.guaranteeAsync(provided)` supports sync, async or indeterminate required capability. Both pass an explicit execution context, admit candidate outputs through the complete required validation pipeline and accept only literal true. Missing knowledge returns false; exceptions and rejections propagate without retries. Provided validators are not executed, even if they are async.

```ts
import { Argument, Guarantee, Type, type SchemaFactory } from '@gorchestra/schema'

const text = Type.from<SchemaFactory<string, [], false>>({
	arguments: [],
	async: false,
	compile: () => (value, ctx) =>
		typeof value === 'string' && value.length >= 2 && value.length <= 5 ? ctx.valid(value) : ctx.invalid([]),
})
const literal = Type.from<SchemaFactory<string, [value: string], false>>({
	arguments: [Argument.string()],
	async: false,
	compile: (expected) => (value, ctx) => (Object.is(value, expected) ? ctx.valid(expected) : ctx.invalid([])),
	guarantee: Guarantee.finite((value) => [value]),
})
const required = text.use('text')()
const hey = literal.use('literal')('hey')
const dot = literal.use('literal')('.')
required.guarantees(hey) // true
required.guarantees(dot) // false
await required.guaranteeAsync(hey) // true
```

`Use` carries Subject as its third generic and `Schema` as its fourth; bare class references default to a never-subject validation view accepting any proof-bearing instance. `UseFactory`/`SchemaFactory`/`SchemaChain` default to acceptance-compatible authoring and preserve the concrete subject. Factory inference normally supplies it; explicitly typed validation-only definitions can erase it through a never-subject view. A general string-subject proof remains usable directly with string information, but that provided handle is not accepted by guarantee comparison. Unknown-subject proofs and acceptance-compatible proofs can receive the injected callback. No strategy tags or alternate binding factory are used.

A provided Schema with any applied Uses privately discards inherited base proof knowledge, including metadata copies, without mutating earlier branches. This deliberately returns false rather than assuming filters or transformations preserve the original output domain. Required chains still execute in full. Executable knowledge is supplied by registered definitions during reconstruction, not serialized in recipes; dedicated proof restoration and general composition are not implemented.

## Arguments and reconstruction

`Argument<Value, Description, Optional>` separates runtime values from reconstruction payloads. `ArgumentValue<Value, Description>` retains the bound value and describes it lazily. Custom Arguments keep open names and callbacks; restoration receives the full Language, not a framework-selected callback or capability subset.

Built-in factories are `Argument.string`, `number`, `boolean`, `literal`, `schema`, `list`, and `record`. Their omitted optional flag defaults to `false`; explicit literal or boolean flags retain their types. `optional: true` permits omission of that positional argument but does not widen Value or Description to include undefined. Explicit undefined still goes through the declared restorer. Required arguments cannot follow optional arguments, and a child Argument's optionality does not make a list or record container optional.

`Argument.literal()` accepts string, number, boolean, and null construction values with the same raw reconstruction payload. Its native Valleyed union rejects non-finite numbers. Unlike other built-in Arguments, `value(...)` validates eagerly before constructing the ArgumentValue; `describe()` then returns the accepted value unchanged, and `restore(...)` validates through the same pipe. Invalid binding or restoration throws ValidationError. This Argument does not enforce equality to a particular constant. It supports the same metadata and optional flags as other primitive Arguments, but supplied undefined remains invalid.

Built-in List and Record Arguments bind each child through its `value(...)` method before returning the parent ArgumentValue. Parent values are fresh outer containers of child-bound outputs, not the original input containers; child object identities are preserved. Descriptions remain lazy and are generated from those same child ArgumentValues without rebinding or repeating transformations. Binding and description failures retain native array-index/record-key diagnostic prefixes. Record binding follows native own-enumerable string-entry behavior; binding, description, and restoration materialize captured entries safely, preserving own `__proto__` keys without changing the output prototype.

Typed binding relies on the authored signature for arity and declared argument types; individual Argument binding behavior may validate or transform supplied values. Restoration validates serialized counts and supplied values through Argument and Rule/Type pipes. An absent `arguments` property defaults to `[]`; omitted positions remain absent, are not padded with undefined, and do not invoke restorers.

`schema.describe()` returns a reconstruction recipe: its bound type name, supplied arguments, ordered `uses`, and explicit metadata. It omits empty arrays, implementation callbacks, definition dumps, and async flags. Binding and attachment do not eagerly describe arguments. The example above produces:

```json
{
	"type": "text",
	"uses": [{ "type": "append", "arguments": ["!"] }],
	"label": "Greeting"
}
```

`Language.restore(description: SchemaDescription)` validates registered names, argument counts and payloads, duplicate Uses, and metadata through compositional Valleyed pipes, then reconstructs the chain without executing value validators. Nested Schema Uses retain their own chains. Framework-owned pipe assertions throw Schema's ValidationError rather than exposing Valleyed PipeError. Internal composition returns native pipe failures so enclosing argument indexes, record keys, and array indexes are retained before the outer assertion converts them. Pipe-derived paths use string segments, including indexes; compiler and restoration failures remain exceptions rather than value-validation results. Restored capability comes from registered definitions and attached Uses, while the public restored handle remains typed with indeterminate capability; use its async execution methods.

Codecs are independent and explicit: `language.encode(value, codecName)` returns `{ codec, value }`, and `language.decode(encoding)` returns the decoded value. Description, restoration, and validation never implicitly invoke codecs.
