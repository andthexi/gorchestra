# @gorchestra/schema

`@gorchestra/schema` is the generic, validation-only framework for author-authored schema languages. Define `Argument`, `Rule` and `Type` contracts, compile a `Language` into typed factories, validate values without transforming them, compare schema contracts with boolean guarantees, and describe/restore schemas through the same language. This package supplies no concrete Gorchestra Type or Rule catalog.

The package root is the public API. Specialized Argument, Guarantee, Rule, Type, Schema and Language modules keep behavior and tests with each responsibility. See `src/language/index.test.ts` for a nested-language validation and restore example, and the guarantee tests alongside Schema and Rule for directional comparison examples.

## Compilation API

`Rule<Compiler>` and `Type<Authoring, Rules>` use protected constructors and static `from` factories. Their authored `compile` callbacks bind declared arguments and return `Validator<Value>` directly: `(value: unknown) => ValidationResult<Value>`. Type and Rule compiler callbacks are internal; `Language.from(types).compile()` exposes registered Type authoring callables, and Schemas expose declared generated Rule methods. Type attaches its declared Rules internally; the Rule map supplies chain-method names and argument types, not the Schema's value type. Validators return `{ valid: true, value }` or `{ valid: false, errors }`.

Generic Types explicitly declare an authoring signature such as `<Value>(child: Schema<Value>) => SchemaWithRules<Schema<readonly Value[]>, ListRules>`. The authored callback returns `Validator<readonly Value[]>`; Language factories return the combined Schema-and-Rule instance without losing child-dependent inference. This explicit authoring signature also applies to generic Types without Rules, because automatically replacing an arbitrary generic validator's return type can erase its child-dependent relationship. `Schema.from(type, validator)` creates a standalone named Schema, and `new Schema(type, validator)` is the protected subclass constructor; `describe()` preserves that supplied type name without requiring Language registration. The [compilation decision](../../docs/schema/adr/2026-12-23-0729-unified-validator-compilation.md) explains this tradeoff.

## Boolean guarantees

`required.guarantee(provided): boolean` asks whether every value accepted by the provided Schema satisfies the complete required Schema. The direction is intentional: the required Schema is the receiver; the provided Schema is the argument. `true` means the framework established the guarantee, while `false` means it did not—including missing proof information. The boolean does not explain why, distinguish uncertainty from incompatibility, or replace validation of actual runtime values.

A Type may declare one optional strategy:

```ts
import { Argument, Guarantee, Type } from '@gorchestra/schema'
import type { Validator } from '@gorchestra/schema'

const literal = Type.from({
	arguments: [Argument.unknown()],
	guarantee: Guarantee.domain<readonly [unknown]>(([value]) => [value]),
	compile:
		(expected: unknown): Validator<unknown> =>
		(value) =>
			Object.is(value, expected)
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Different literal'] }] },
})
```

`Guarantee.domain` declares exhaustive finite candidate values for that Type configuration; it is not a sample list. The framework validates each candidate against the complete provided Schema, discards candidates rejected there, and validates the remaining values against the complete required Schema. This includes applied Rules. A provided empty domain—or one wholly excluded by its Rules—therefore guarantees any requirement. Domain checking bypasses Type and Rule guarantee callbacks. Exhaustiveness is trusted author semantics: declaring examples as exhaustive can overstate a guarantee.

When the provided Schema has no domain, the required Type must supply `Guarantee.compare`. The callback receives required and provided views, then a framework-supplied recursive `compareSchemas(required, provided)` function. The required view's arguments are inferred from its Type descriptors; the provided view's arguments are unknown because its Type may differ. A Type callback can support cross-Type comparisons, but matching Type identity alone is not proof for a compound Type: its children must be accounted for by the callback and recursive comparisons.

Rules use a bare callback rather than the `Guarantee` class:

```ts
import { Argument, Rule } from '@gorchestra/schema'

const minimum = Rule.from({
	arguments: [Argument.number()],
	compile: (minimum: number) => (value: unknown) =>
		typeof value === 'string' && value.length >= minimum
			? { valid: true, value }
			: { valid: false, errors: [{ path: [], messages: ['Too short'] }] },
	guarantee: (required, provided) => provided[0] >= required[0],
})
```

The Rule guarantee receives readonly required/provided argument tuples in that order, inferred from the descriptors. It has no Type view or recursive comparison. Without a provided finite domain, after the required Type comparison succeeds, each required Rule application must be explicitly proved by a provided application with the same local Rule-map key and Rule definition. Repeated applications stay cumulative, additional provided Rules are allowed, and a missing callback or application means false. No-argument Rules opt in explicitly with `guarantee: () => true`; identical arguments or empty tuples do not imply success.

Guarantee callbacks and domain exhaustiveness are trusted author claims; the framework composes them but is not a theorem prover for arbitrary predicates. This contract is separate from `validate`: runtime inputs still require validation. Guarantee metadata and executable callbacks are not serialized; Language restoration rebuilds behavior from its live definitions and restored arguments. The baseline portable description remains codec-free: unknown in-memory arguments can be captured as supplied, but unsupported values still fail description instead of being silently coerced. This does not add a lossless codec.

Protected constructors permit subclasses, but inherited factories and Schema metadata/Rule copies do not promise to retain subclass-specific instance state. The default Schema factory constructs base Schema instances; authors needing subclass preservation must provide and verify their own compatible factory behavior.
