# @gorchestra/schema-language

`@gorchestra/schema-language` is the private ESM package for shared Gorchestra Types, Rules, and codecs. It builds on the generic [`@gorchestra/schema`](../schema/README.md) framework and exports a `language` singleton with inferred factories `s`. The concrete catalog contains `string`, `number`, `boolean`, `null`, `is`, `in`, `list`, `tuple`, and `object`, with a `min` Use available on strings and lists. It provides no protocol, reference, child-request, acquisition, or envelope validation catalog.

## Authoring and validation

```ts
import { language, s } from '@gorchestra/schema-language'

const schema = s.object({
	name: s.string().min(2, 'Name is too short'),
	kind: s.is('person'),
	role: s.in(['reader', 'writer']),
	active: s.boolean(),
	empty: s.null(),
	tags: s.list(s.string()).min(1),
	location: s.tuple([s.string(), s.number()] as const),
})

schema.assert({
	name: 'Ada',
	kind: 'person',
	role: 'reader',
	active: true,
	empty: null,
	tags: ['math'],
	location: ['London', 37],
})
const restored = language.restore(schema.describe())
await restored.assertAsync({
	name: 'Ada',
	kind: 'person',
	role: 'reader',
	active: true,
	empty: null,
	tags: ['math'],
	location: ['London', 37],
})
```

Primitive string validation accepts strings without implicit trimming; number validation accepts finite numbers. `s.boolean(message?)` accepts only primitive booleans, and `s.null(message?)` accepts only null, not undefined. Both are synchronous, have no Rules, and preserve accepted values without coercion. Composite validation preserves successful child transformations and returns fresh ordinary containers without mutating submitted values. Object returns only declared fields; List and Tuple return only validated indexed items. Extra properties and symbols are dropped, and source prototypes, property attributes, and frozen/sealed/non-extensible state are not copied. Declared accessors are read once per input snapshot. List and Tuple validate every position, including holes as undefined, and materialize successful child outputs as own elements. Tuple validates exact length. No extra-property preservation option is currently exposed.

`s.is(expected, message?)` accepts exactly one string, number, boolean, or null constant; its Value type is that literal. `s.in(values, message?)` accepts any listed constant and infers their union without requiring `as const` for inline arrays. Both are synchronous and rule-free, compare with `===` without coercion, and preserve matching input values. Bound non-finite numbers are rejected. Positive and negative zero compare equal. In validates and snapshots its member list when authored; later mutation of the caller's array does not change the contract or its description. An empty list is allowed and produces an always-invalid contract with Value type `never`.

Validation results are `{ valid: true, value }` or `{ valid: false, error: ValidationError }`; inspect `error.errors` for structured `path` and `messages` entries. Composite failures retain complete nested paths and execute later children even after an earlier returned failure. A child failure remains invalid even when its diagnostic list is empty. Thrown exceptions and rejected promises remain exceptions, not returned validation failures.

`validate` and `assert` are synchronous and available only for known synchronous contracts. `validateAsync` and `assertAsync` support either capability. This package's composite authoring explicitly declares each bound validator's capability from its child contracts; the generic framework does not infer it from Arguments. All-sync composites stay immediate, known async children make composites async, and indeterminate object/tuple shapes retain boolean capability. Metadata copies and Language reconstruction preserve that declaration policy.

`min(minimum, message?)` is available once per authored branch. Chaining returns a new Schema with `min` removed from availability; the original branch remains reusable. Repeated Uses are rejected during reconstruction. The message Argument owns supplied-value acceptance; omission and supplied arguments remain distinct in descriptions.

## Descriptions and codecs

Schema descriptions are reconstruction recipes with a bound `type`, supplied `arguments`, ordered `uses`, and explicit metadata. Empty argument/use arrays are omitted. Type definitions still describe their available Rule registry under `rules`; that is separate from authored Schema `uses`.

`language.restore(description)` accepts a `SchemaDescription` and reconstructs registered Types, child Schemas, Uses, and metadata without running value validators. A restored handle has indeterminate static capability, so use its async execution methods. Decoder results are unknown: validate transported payload shapes before supplying typed descriptions to restoration.

The Language registers explicit `json` and `devalue` codecs. Select a codec with `language.encode(value, codecName)`; `language.decode(encoding)` routes by the recorded key and returns unknown. Encoding and decoding never happen implicitly during construction, description, restoration, or validation.

JSON uses native stringify/parse behavior and rejects a root undefined. It omits undefined object fields and represents undefined array positions as null, so it is not suitable for preserving explicitly supplied undefined Arguments. Devalue preserves supported richer values, including undefined object fields and array positions. Codec failures propagate.

The [catalog wiring test](src/index.ts) checks only Type/factory and codec registration. Concrete behavior belongs to the [Type implementations and in-source tests](src/types/), [shared Rules and in-source tests](src/types/__rules/), and [codec implementations and tests](src/codecs/); framework behavior belongs to `@gorchestra/schema`. Standalone contracts use the framework's `Schema.from({ type, validator, arguments })` factory with a Validator and bound ArgumentValues; there is no positional Schema constructor API.
