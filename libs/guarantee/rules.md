# Guarantee design rules

These package-local rules apply to the experimental guarantee design. They supplement the [general project rules](../../docs/RULES.md).

## Variant-provided behavior

When a class supports multiple behavioral variants, each variant must supply its own executable behavior through the construction definition. The shared class retains that definition and delegates operations to its supplied functions; it must not switch on a variant tag to select implementations.

Factories own the behavior they introduce. Shared, variant-independent responsibilities may remain in a class only when that class owns the invariant. Discriminated unions remain appropriate for data, legal-state modeling, and inert metadata; this rule concerns dispatching behavioral implementations.

The existing [Argument](../schema/src/arguments.ts) demonstrates the pattern: variants supply `bind` and `restore`, and `value()` and `restore()` delegate to those functions. [Bound](src/bound.ts) is direction-neutral endpoint data: its value and inclusive flag do not constitute behavioral variants. Do not invent behavioral strategies for inert data flags. [Interval](src/interval.ts) owns start/end interpretation and supplies its membership, emptiness, intersection, subtraction, and inclusion behaviors through variant definitions rather than relying on a central `kind` switch. [Domain](src/domain.ts) supplies its union-level behaviors in the same way.

A membership function alone cannot generally establish emptiness. An admitted value proves nonemptiness, but rejected samples do not prove that no value can be admitted. Each Interval variant must supply its emptiness behavior using its own authoritative knowledge, preserving unknown results when proof is unavailable.

## Ordering compatibility ownership

The higher orchestration layer owns establishing compatible ordering and carrier semantics before composing these building blocks. Interval and Domain trust that prerequisite; they must not assert ordering-function identity during construction or binary operations. Different function references can implement the same ordering.

The prototype Guarantee declares canonical ordering functions as binding context, supplies resolved input/output contexts to effect compilers, and admits known summaries at stage boundaries. Matching those context identities is an orchestration check, not a proof that arbitrary functions have equivalent semantics.

Validation of a primitive's own contract, such as rejecting an impossible ordering result, remains with that primitive. Moving compatibility checks upward does not remove those local guards.

## Promotion

Extraction into this experimental package does not promote these rules project-wide. On separately authorized project-wide promotion, move the accepted variant-provided-behavior rule into `docs/RULES.md`, update guidance links and remove the local duplicate. Until then, keep the rule here and leave the general rules unchanged.
