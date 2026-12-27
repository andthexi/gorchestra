# Guarantee

`@gorchestra/guarantee` is an experimental standalone package for the set-theoretic guarantee design copied from the isolated Schema prototype. It exports ordered domains, authored effects and an immutable comparison orchestrator. It does not depend on Schema, replace its active Guarantee implementation or migrate consumers. Its [agent guidance](AGENTS.md) owns work boundaries, and [rules.md](rules.md) owns package-local variant behavior.

```ts
import { Bound, Domain, DomainEffect, Guarantee, Interval } from '@gorchestra/guarantee'
import type { DomainKnowledge, Order, OrderFn } from '@gorchestra/guarantee'
```

Run the owning tests with `pnpm --filter @gorchestra/guarantee test`.

Shared `Order` and `OrderFn<Value>` types live in [`order.ts`](src/order.ts).

## Bound

[`bound.ts`](src/bound.ts) implements `Bound<Value>`, a direction-neutral endpoint:

- `Bound.from({ value, inclusive })` snapshots its endpoint definition.
- Read-only `value` and `inclusive` getters expose its data.
- `compare(other, order)` compares endpoint positions: `-1` means before, `0` equal, and `1` after under the supplied ordering.

Bound does not know whether it is the start or end of an interval. It does not own containment, restriction strength, or start/end compatibility checks. Inclusivity is inert endpoint data; equal endpoint values compare equal even when their inclusive flags differ.

The caller supplies an ordering function returning `-1`, `0`, or `1`. It must describe a consistent total order over the values being considered. Ordering errors propagate, and impossible ordering results throw. Bound neither chooses a numeric universe nor executes a validator.

```ts
const order = (left: number, right: number): -1 | 0 | 1 => {
	if (left < right) return -1
	if (left > right) return 1
	if (left === right) return 0
	throw new Error('Numbers are unordered')
}

const included = Bound.from({ value: 3, inclusive: true })
const excluded = Bound.from({ value: 3, inclusive: false })

included.compare(excluded, order) // 0: same position
included.compare(Bound.from({ value: 4, inclusive: true }), order) // -1
```

A bound retains its endpoint value by reference; it does not clone or freeze object contents. Its own state is private and read-only. Bound is exposed through the package facade for authored interval construction.

## Interval

[`interval.ts`](src/interval.ts) interprets the [Bound contract](#bound) through `start` and `end` slots in `Interval<Value>`. Each factory supplies `contains`, `isEmpty`, `intersect`, `subtract`, and `isSubsetOf` behaviors. The class retains those functions and delegates operations without a variant tag. Ordering compatibility is a prerequisite established by higher orchestration, not checked by Interval.

- `Interval.from({ order, start?, end? })` snapshots the endpoint slots. A missing side is unbounded; missing both sides describes the whole chosen ordered carrier, not unknown knowledge.
- `Interval.point(value, order)` uses the same inclusive endpoint in both slots. Its carrier type is inferred from the ordering, not narrowed to the endpoint literal.
- `Interval.empty(order)` explicitly describes a known empty interval.
- Read-only `order` exposes the supplied ordering as metadata.
- `contains(value)` checks both supplied restrictions.
- `intersect(other)` returns a fresh interval using the tighter restrictions on both sides, leaving the operands unchanged.
- `subtract(other)` returns the remaining intervals outside the other interval, preserving complementary endpoint inclusivity. It discards only fragments proven empty; unresolved fragments remain.
- `isEmpty()` and `isSubsetOf(other)` return `'proven'`, `'disproven'`, or `'unknown'` for their respective questions.

The same Bound can serve either slot. As a start it admits later values; as an end it admits earlier values. An equal value is admitted only when that endpoint is inclusive.

Interval owns restriction-strength interpretation: a later start is tighter, while an earlier end is tighter. At an equal position, an exclusive endpoint is tighter than an inclusive endpoint in either slot. Bound's positional comparison does not encode these rules.

Each interval retains its ordering function. The higher orchestration layer must establish compatible ordering and carrier semantics before combining intervals. Interval trusts that prerequisite and does not compare ordering-function identities; distinct functions may implement the same order. It still propagates ordering errors and rejects impossible ordering results. It does not infer a numeric universe or run validators.

### Proof policy

The prototype deliberately does not assume that the carrier is dense or nonempty:

- The empty variant supplies known-empty behavior, an always-false membership function, empty intersections, and proven inclusion.
- The point variant supplies known-nonempty behavior from its given value. Its membership uses ordering equality; intersection and inclusion check the point against the target's membership function.
- The endpoint-backed variant proves emptiness for a start after its end or an excluded equal-position interval, and disproves emptiness with an admitted endpoint.
- Endpoint-backed inclusion is proven for a known-empty source or when the source's restrictions cover both target restrictions.
- Inclusion is disproven only by a supplied endpoint that the source admits and the target rejects. Candidates come from either interval; a failed restriction-strength comparison alone is not a counterexample.
- Otherwise the result is unknown. For example, open `(3, 4)` cannot be classified as empty using ordering alone, and an unbounded interval has no endpoint witness of its own.

A membership function alone cannot generally establish emptiness. Variants supply their own `isEmpty` behavior rather than making the class infer it from rejected samples. Where the endpoint-backed variant needs witnesses or ordering relationships, it checks them per query; successful membership calls do not teach or mutate the interval.

Endpoint values remain references as specified by Bound. Changing an object's endpoint value is reflected in later queries rather than hidden by a cached emptiness proof. An intersection selects the currently tighter endpoints; it is not a live conjunction that later reselects endpoints when the operands change.

Using `order` from the Bound example:

```ts
const required = Interval.from({ order, end: Bound.from({ value: 10, inclusive: false }) })
const belowFour = Interval.from({ order, end: Bound.from({ value: 4, inclusive: false }) })
const aboveTwelve = Interval.from({ order, start: Bound.from({ value: 12, inclusive: false }) })

Interval.point(3, order).isSubsetOf(required) // 'proven'
belowFour.isSubsetOf(required) // 'proven'
aboveTwelve.isSubsetOf(required) // 'unknown': no admitted endpoint witness
Interval.from({ order }).isSubsetOf(required) // 'disproven': 10 is a counterexample

const common = belowFour.intersect(Interval.from({ order, start: Bound.from({ value: 1, inclusive: true }) }))
common.contains(3) // true
common.contains(4) // false
```

Interval is exposed through the package facade for authored domain construction.

## Domain

[`domain.ts`](src/domain.ts) implements `Domain<Value>`, a finite union of intervals under one ordering. Its factories supply membership, emptiness, intersection, and inclusion behaviors; the class retains and delegates them without rechecking the orchestrator's ordering compatibility prerequisite.

- Read-only `order` exposes binding metadata for the prototype Guarantee; Domain does not assert compatibility.
- `Domain.from({ order, intervals })` snapshots the interval list without asserting child ordering identities. Higher orchestration owns compatibility across all constituents and operands. Overlapping and duplicate intervals are retained; construction does not sort or merge them.
- `Domain.empty(order)` supplies known-empty behavior.
- `contains(value)` succeeds when any constituent interval admits the value. Gaps between intervals remain gaps.
- `isEmpty()` is proven when every constituent is proven empty, disproven when any constituent is known nonempty, and unknown otherwise. A union with no intervals is known empty.
- `intersect(other)` composes pairwise interval intersections into a fresh Domain.
- `isSubsetOf(other)` subtracts each required interval from the source fragments and classifies the remaining union's emptiness. It supports collective coverage by multiple required intervals; it does not require one required interval to cover each source interval.

Subtraction belongs to [Interval](#interval), which owns splitting and complementary endpoint inclusivity. Domain owns the union-level iteration and proof aggregation. Remaining fragments known nonempty prove non-inclusion; unresolved residual gaps remain unknown rather than becoming guessed counterexamples.

Using `order` from the Bound example:

```ts
const provided = Domain.from({
	order,
	intervals: [
		Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		}),
	],
})
const required = Domain.from({
	order,
	intervals: [
		Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: true }),
		}),
		Interval.from({
			order,
			start: Bound.from({ value: 5, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		}),
	],
})

provided.isSubsetOf(required) // 'proven': collective coverage
```

Domain is exposed through the package facade for authored knowledge summaries.

## DomainEffect

[`domain-effect.ts`](src/domain-effect.ts) implements `DomainEffect<Input, Output>`. Each variant supplies `forward` and `backward` functions; the class retains the definition and delegates without identifying the variant or executing validators.

Knowledge is explicit data: `{ known: true, domain }` provides a domain summary, while `{ known: false }` means no usable summary. Unknown knowledge is not an empty domain and is not the same as a represented Domain whose emptiness query returns unknown.

The operator-selected contract uses directional safe bounds:

- A known forward result covers every possible successful output for inputs covered by the incoming knowledge. It may contain values that execution never produces.
- A known backward result contains only inputs guaranteed to pass this step and land in the guaranteed downstream requirement. It may omit other acceptable inputs.
- Unknown results make neither claim. They must not be converted to empty domains.
- Inclusion of a provided output cover in a required input guarantee is sufficient for compatibility. Non-inclusion between those summaries alone is not evidence of a realizable failing output; the higher orchestration layer owns that interpretation.

Entry points:

- `DomainEffect.from({ forward, backward })` retains both authored behaviors. Authors must provide each direction; unsupported reasoning returns unknown explicitly.
- `DomainEffect.identity<Value>()` preserves known or unknown knowledge unchanged.
- `DomainEffect.filter(domain)` represents exact filtering by the supplied Domain's membership, preserving values. Known forward/backward inputs are intersected with that filter. Unknown incoming output knowledge still gains the filter's output bound; an unknown downstream requirement remains unknown when reasoning backward.
- `DomainEffect.none<Input, Output>()` supplies no knowledge in either direction.
- `forward(knowledge)` returns output-cover knowledge.
- `backward(knowledge)` returns guaranteed-input knowledge.

Ordering/carrier compatibility, composition across complete pipelines, and runtime validation remain outside DomainEffect. Custom behavior functions own the soundness of their summaries; DomainEffect does not infer transformations from executable callbacks.

Using `order` from the Bound example:

```ts
const belowFourDomain = Domain.from({
	order,
	intervals: [Interval.from({ order, end: Bound.from({ value: 4, inclusive: false }) })],
})
const effect = DomainEffect.filter(belowFourDomain)

const outputs = effect.forward({ known: false }) // known output cover: belowFourDomain
const inputs = effect.backward({ known: false }) // unknown downstream requirement stays unknown
```

DomainEffect and DomainKnowledge are exposed through the package facade for effect authoring.

## Guarantee

[`guarantee.ts`](src/guarantee.ts) is this package’s experimental orchestrator, not Schema’s active Guarantee. It owns ordered effect composition and canonical ordering-context admission; lower mathematical building blocks do not repeat those checks.

- `Guarantee.from({ order })` establishes an identity pipeline with the supplied canonical input/output ordering context.
- `chain({ order, compile })` returns a new pipeline. `order` declares the next output context; `compile({ input, output })` receives resolved ordering functions and creates the next DomainEffect once. The previous output type determines the next effect's input type. Existing branches remain unchanged.
- `forward(knowledge)` composes effects in execution order; omitted input knowledge is explicitly unknown.
- `backward(requirement)` composes effects in reverse order.
- `guarantees(provided)` compares the provided pipeline's forward output cover with the required pipeline's backward guaranteed-input domain, seeded from a known unrestricted terminal domain.

Known input, intermediate, and result domains must use their declared canonical ordering function. Comparison requires the provided output context to match the required input context before invoking effects. A mismatch is an invalid binding and throws; the orchestrator does not rebind domains or try to prove semantic equivalence between arbitrary ordering functions. Authors still own the soundness of their behavior functions and their use of the supplied context.

The comparison returns true only for proved inclusion, including a provided output cover known empty. Unknown knowledge or failed summary inclusion returns false, meaning not proved—not a proven incompatible output. It does not execute validators or generate sample inputs.

Using `order` and `belowFourDomain` from the earlier examples:

```ts
const provided = Guarantee.from({ order }).chain({
	order,
	compile: () => DomainEffect.filter(belowFourDomain),
})
const required = Guarantee.from({ order }).chain({
	order,
	compile: ({ input }) =>
		DomainEffect.filter(
			Domain.from({
				order: input,
				intervals: [Interval.from({ order: input, end: Bound.from({ value: 10, inclusive: false }) })],
			}),
		),
})

required.guarantees(provided) // true
```

Guarantee is exposed through the package facade. The original ignored prototype remains unchanged; this package has its own tests, TypeScript project and repository-wide quality-gate coverage.

## Remaining design work

- Structural arrays require a collection domain with element and length constraints. The array effect lifts the child’s complete Guarantee; child effects must not be flattened into the parent chain. Unknown child knowledge cannot establish acceptance of nonempty arrays, while length-zero cases may remain provable. No structural collection operations are implemented here.
- The current Domain is an interval union. Generalizing the domain behavior contract and the orchestrator’s scalar ordering/unrestricted-terminal assumptions is proposed before adding structural representations; arrays must not be forced into arbitrary scalar intervals.
- General transformations require authored image/preimage analysis or conservative summaries. Known finite-point mapping and specialized uppercase reasoning are not implemented.
- Binding effects to active Type/Rule/Use/Schema construction and migrating consumers remain separate, unauthorized work.
