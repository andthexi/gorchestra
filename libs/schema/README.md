# Schema

`@gorchestra/schema` provides reusable building blocks for authored validation languages. It supplies no concrete consumer Type, Rule, or Codec catalog. The public surface is [`src/index.ts`](src/index.ts); the [framework context](../../docs/schema/CONTEXT.md) owns terminology and relationships.

The sections below follow the building blocks: execution and proof/value primitives, validators, bound Uses, Schema composition, authoring definitions, and Language registration.

## Execution foundation

`ExecutionContext<Mode>` owns generic execution, independently of validation:

- `execute(async, operation)` admits declared work before invoking its thunk.
- `map(value, apply)` maps immediately in synchronous mode and awaits in asynchronous mode.
- Synchronous mode rejects declared async operations before invocation and rejects undeclared input/output thenables. Async mode schedules execution through Promises. Exceptions and rejections propagate without retries.

Validation and proof code reuse this engine; they do not supply independent mode implementations.

## Standalone guarantee knowledge

`Guarantee.none()` explicitly represents unavailable proof knowledge. It accepts supplied construction arguments and subjects without inspecting them, and its bound proof always returns false; it never invokes required admission. It is not an empty finite domain and is never supplied implicitly.

`Guarantee.compare(compile)` retains an authored proof compiler. `guarantee.compile(...args)` binds its construction arguments into a proof whose subject is chosen by the author. `ProofCompiler<Args, Subject>` and `ProofFn<Subject>` describe those signatures; `Acceptance<Value>` is the value-admission callback used by finite proofs.

`Guarantee.finite(domain)` captures an exhaustive domain once per binding and returns a reusable acceptance proof. It visits values in order, preserving identities, duplicates, and sparse positions, and stops at the first rejection. Only literal `true` admits a value. An explicitly empty domain succeeds without invoking acceptance; it is not a substitute for unknown knowledge. See [guarantee knowledge](../../docs/schema/CONTEXT.md#guarantee-knowledge) for the meaning and limits of authored output compatibility.

```ts
import { ExecutionContext, Guarantee, type Acceptance } from '@gorchestra/schema'

const minimum = Guarantee.compare((required: number) => (provided: number) => provided >= required)
minimum.compile(10)(20) // true

const literal = Guarantee.finite((value: number) => [value])
const proof = literal.compile(42)
proof((value) => value >= 10, new ExecutionContext(false)) // true

const accepts: Acceptance<number> = (value, ctx) => ctx.execute(true, () => Promise.resolve(value >= 10))
await proof(accepts, new ExecutionContext(true)) // true
```

Proofs use the [execution foundation](#execution-foundation). Guarantee does not inspect validators or compare Schemas itself; bound contract comparison belongs to [Use](#execution-and-composition).

## Arguments and reconstruction

`ArgumentValue<Value, Description>` retains a runtime value and a lazy describer. Reading `.value` does not describe it; each `.describe()` invokes the supplied callback with that retained value.

`Argument<Value, Description, Optional>` adds a parameter descriptor and binding/restoration behavior:

- `value(value)` invokes the author's `bind` callback, which returns an ArgumentValue.
- `describe()` describes the parameter definition, not a bound value.
- `restore(description, language)` reverses the reconstruction payload. Custom restoration receives the full Language.

Authors supply one forward `bind` callback plus a separate `restore` callback, not separate top-level binding and description callbacks. Runtime values and payloads may have different types.

Built-in factories are `string`, `number`, `boolean`, `literal`, `schema`, `list`, and `record`. Their optional flag defaults to `false`. Optionality permits positional omission, not automatic acceptance of supplied undefined, and container optionality does not follow a child's flag. Definition-level parameter ordering belongs to [Rule](#authoring).

`Argument.literal()` retains string, number, boolean, or null values and validates lazily during description/restoration. Non-finite numbers and supplied undefined are rejected; negative zero remains accepted. It does not enforce equality to a particular constant or perform JSON conversion.

List and Record bind each child once and produce fresh outer containers of child-bound outputs, preserving child identities. They retain child ArgumentValues for later descriptions without rebinding. Record mapping follows native own-enumerable string-entry behavior, with no special preservation guarantee for prototype-sensitive keys. Schema Arguments delegate child recipes to the supplied Language.

## Validator and ValidationContext

`Validator<Value, Args, Async, Subject = unknown>` retains a validation compiler and declared capability. `compile(...args)` returns a `ValidatorFn<Value, Async>`; it does not create an executable Use or Schema.

Its required third constructor argument is a Guarantee sharing the validation compiler's construction arguments. Supply `Guarantee.none()` explicitly when no proof knowledge is authored. The read-only `guarantee` getter returns that definition. Construction and validation compilation do not compile proof knowledge; the proof subject is independent of the validated value and declared validation capability. [Use](#execution-and-composition) owns binding it into an executable handle.

`ValidationContext<Mode>` extends the [execution foundation](#execution-foundation) with:

- `valid(value)`: `{ valid: true, value }`, retaining the authoritative output.
- `invalid(errors)`: `{ valid: false, error: ValidationError }`, merging messages by path without changing authored errors. An empty diagnostic list remains a failure.
- `run(child, value)`: execution through the child's synchronous or asynchronous Runnable entrypoint, with declared async children rejected before invocation in synchronous mode.

`ValidationError.errors` contains `{ path, messages }` entries. Thrown validator exceptions remain distinct from returned failures. Composite authors own traversal, child-output collection, and path prefixes.

## Pipe error bridge

Framework pipe assertions expose ValidationError rather than native pipe errors. The internal `utils.ts` bridge retains nested argument indexes, record keys, and message order before the outer assertion converts diagnostics; individual restoration layers reuse it.

## Execution and composition

`Use.from({ type, validator, arguments, ...metadata })` accepts bound ArgumentValues, snapshots them, and binds validation and required proof knowledge once with their runtime values. `Use<Value, Async, Subject>` owns Runnable methods:

- `validate(value)` returns a result for known-sync capability; `validateAsync(value)` supports either mode and returns a Promise.
- `assert(value)` returns the authoritative output or throws the returned ValidationError; `assertAsync(value)` is its async counterpart.
- `metadata(...)` creates an independent metadata copy without rebinding.
- `describe()` assembles its name, supplied argument descriptions, and authored metadata. Empty argument arrays are omitted.

`required.guarantees(provided)` invokes the provided bound proof with required-side admission and is available only for known-sync required capability. `guaranteeAsync` selects async mode. Both accept only literal proof success, return false for explicit None knowledge, and never execute provided validation. Provided proof subjects must accept the injected admission callback; arbitrary subjects remain valid for ordinary validation. Bound proofs are private and omitted from recipes.

Schema extends Use and adds composition, not another set of Runnable methods. `Schema.from` accepts the Use definition plus optional `availableUses`. Generated fluent methods and `chain(name, use)` return immutable branches with that name removed from availability. Unavailable, repeated, mismatched, and member-colliding names are rejected.

Schema runs its base first; base failure skips attached Uses. Otherwise Uses run in order with the latest successful output. Returned failures contribute errors without replacing that output or skipping later Uses. Schema aggregates capability from its base and applied Uses; available but unapplied factories do not contribute. Its description adds ordered `uses` to the base Use recipe, and a complete Schema can itself be attached as a Use. Parent metadata remains separate from attached Use metadata.

Required guarantee comparison uses the complete Schema chain. As a provided contract, a Schema replaces inherited base proof knowledge with a bound `Guarantee.none()` after any attached Uses because final outputs may differ; metadata copies preserve that refusal without changing earlier branches. General transformed-domain proof composition is not inferred.

## Authoring

`Rule<Authoring>` extends Validator with declared Argument descriptors, definition metadata, named Use factories, and positional restoration pipes. Required descriptors cannot follow optional descriptors. `rule.use(name)` returns the complete authored function, binds only supplied arguments, and creates a named Use. Definition metadata and authored Use metadata are separate.

`Type<Authoring>` extends Rule with a compatible Rule registry and Schema factories. `type.use(name)` creates a Schema whose available factories come from that registry. Type's restoration pipe validates registered Use recipes and duplicate names; it reuses Rule's positional argument restoration rather than defining it again.

Rule and Type definitions require `arguments`, `async`, `guarantee`, and a `compile` callback returning a validation function. Their Guarantee is acceptance-compatible knowledge with authoring-derived construction arguments; use `Guarantee.none()` explicitly where knowledge is unavailable. Type derives its Rule registry from its complete authoring signature. `UseFactory`, `SchemaFactory`, and `TypeAuthoring` preserve generic relationships; the [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) explains this annotation tradeoff.

```ts
import { Argument, Guarantee, Language, Rule, Type, type TypeAuthoring, type UseFactory } from '@gorchestra/schema'

const append = Rule.from<UseFactory<string, [suffix: string], false>>({
	guarantee: Guarantee.none(),
	arguments: [Argument.string()],
	async: false,
	compile: (suffix) => (value, ctx) => ctx.valid(String(value) + suffix),
})
const text = Type.from<TypeAuthoring<string, [], false, { append: typeof append }>>({
	guarantee: Guarantee.none(),
	arguments: [],
	async: false,
	compile: () => (value, ctx) =>
		typeof value === 'string' ? ctx.valid(value.trim()) : ctx.invalid([{ path: [], messages: ['Expected text'] }]),
	rules: { append },
})
const language = Language.from({ types: { text }, codecs: {} })
const schema = language.compile().text().append('!').metadata({ label: 'Greeting' })
schema.assert(' hello ') // 'hello!'
```

## Explicit asynchronous capability

`Type.from` uses primitive binding with its definition's capability. `Type.composite(definition, capability)` declares the bound Validator capability through an author-supplied callback. The callback receives construction arguments and accounts for the validator's own work and child execution; Arguments do not infer capability.

```ts
import { Argument, Guarantee, Type, type Schema, type SchemaChain } from '@gorchestra/schema'

type Delegating = <Async extends boolean>(
	child: Schema<string, Record<never, never>, Async>,
) => SchemaChain<string, Record<never, never>, Async>

const delegate = Type.composite<Delegating>(
	{
		guarantee: Guarantee.none(),
		arguments: [Argument.schema<string, boolean>()],
		async: false,
		compile: (child) => (value, ctx) => ctx.run(child, value),
	},
	(child) => child.async,
)
```

The policy survives Type metadata copies and registration. It runs at binding before validation compilation, not during Type construction or description. A failed policy does not compile the validator. Runnable mode handling belongs to [Use](#execution-and-composition), not Type.

## Language and codecs

`Language.from({ types, codecs })` snapshots both explicit registries. `compile()` exposes named Type factories without binding validators; `describe()` maps registered names to Type definitions. It forwards each Type's complete authoring signature rather than reconstructing it.

`restore(description: SchemaDescription)` dispatches through registered Type restoration pipes and assembles the resulting base Schema and ordered Uses. Nested Schema Arguments use the same Language. Reconstruction may bind compilers, but does not run value validation or implicitly invoke codecs. Restored handles have indeterminate static capability; use their async methods.

`Codec` retains authored synchronous `encode` and `decode` callbacks; it supplies no serialization algorithm. Language owns explicit routing: `encode(value, codecName)` returns `{ codec, value }`, and `decode(encoding)` invokes the registered decoder and returns unknown. Unknown codec names are rejected before callback invocation. Concrete encoding semantics belong to the codec's author.
