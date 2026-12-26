# @gorchestra/schema-language

`@gorchestra/schema-language` is the private ESM package for shared Gorchestra Types, Rules, and codecs. It uses the generic [`@gorchestra/schema`](../schema/README.md) framework internally and exports a `language` singleton with inferred factories `s`, plus explicit validation consumer types. It does not forward framework constructors. The concrete catalog contains `string`, `number`, `list`, `tuple`, and `object`, with a `min` Use available on strings, lists, and tuples. It provides no protocol, reference, child-request, acquisition, or envelope validation catalog.

## Consumer types

`Schema<Value>` is the default async-safe view accepting synchronous, asynchronous and indeterminate native Schemas. It exposes the universal `validateAsync`, `assertAsync` and `guaranteeAsync` entry points without making synchronous methods callable; its `async` property need not be true. `SyncSchema<Value>` is the explicit known-synchronous view with synchronous entry points, and every SyncSchema is assignable to Schema.

```ts
import { s } from '@gorchestra/schema-language'
import type { Schema, SyncSchema } from '@gorchestra/schema-language'

const text: SyncSchema<string> = s.string().min(2)
const input: Schema<string> = text
await input.assertAsync('Ada')
```

These are type-only views of the same instances, not wrappers. Concrete factory results retain their value, capability and available-Rule inference. An explicitly widened Schema reference has boolean capability; it does not recover a lost literal. Consumers that accept either capability should use Schema and await the async entry points regardless of the supplied Schema's actual capability.

`SchemaValue<Instance>` extracts the authoritative successful value. `ValidationResult<Value>`, `ValidationError` and `ValidationPathError` are exported as types for the existing result and error contracts; no additional error representation or runtime constructor is introduced.

## Authoring and validation

```ts
import { language, s } from '@gorchestra/schema-language'

const schema = s.object({
	name: s.string().min(2, 'Name is too short'),
	tags: s.list(s.string()).min(1),
	location: s.tuple([s.string(), s.number()] as const),
})

schema.assert({ name: 'Ada', tags: ['math'], location: ['London', 37] })
const restored = language.restore(schema.describe())
await restored.assertAsync({ name: 'Ada', tags: ['math'], location: ['London', 37] })
```

Primitive string validation accepts strings without implicit trimming; number validation accepts finite numbers. Composite validation preserves successful child transformations and returns new containers without mutating submitted values. Object preserves prototypes, extra own properties, and property descriptors. List and Tuple validate every position, including holes as undefined, and materialize successful child outputs as own elements. Tuple validates exact length.

Validation results are `{ valid: true, value }` or `{ valid: false, error: ValidationError }`; inspect `error.errors` for structured `path` and `messages` entries. Composite failures retain complete nested paths and execute later children even after an earlier returned failure. A child failure remains invalid even when its diagnostic list is empty. Thrown exceptions and rejected promises remain exceptions, not returned validation failures.

`validate` and `assert` are synchronous and available only for known synchronous contracts. `validateAsync` and `assertAsync` support either capability. This package's composite authoring explicitly declares each bound validator's capability from its child contracts; the generic framework does not infer it from Arguments. All-sync composites stay immediate, known async children make composites async, and indeterminate object/tuple shapes retain boolean capability. Metadata copies and Language reconstruction preserve that declaration policy.

`min(minimum, message?)` is available once per authored branch. Chaining returns a new Schema with `min` removed from availability; the original branch remains reusable. Repeated Uses are rejected during reconstruction. The message Argument owns supplied-value acceptance; omission and supplied arguments remain distinct in descriptions.

## Descriptions and codecs

Schema descriptions are reconstruction recipes with a bound `type`, supplied `arguments`, ordered `uses`, and explicit metadata. Empty argument/use arrays are omitted. Type definitions still describe their available Rule registry under `rules`; that is separate from authored Schema `uses`.

`language.restore(description)` accepts a `SchemaDescription` and reconstructs registered Types, child Schemas, Uses, and metadata without running value validators. A restored handle has indeterminate static capability, so use its async execution methods. Decoder results are unknown: validate transported payload shapes before supplying typed descriptions to restoration.

The Language registers explicit `json` and `devalue` codecs. Select a codec with `language.encode(value, codecName)`; `language.decode(encoding)` routes by the recorded key and returns unknown. Encoding and decoding never happen implicitly during construction, description, restoration, or validation.

JSON uses native stringify/parse behavior and rejects a root undefined. It omits undefined object fields and represents undefined array positions as null, so it is not suitable for preserving explicitly supplied undefined Arguments. Devalue preserves supported richer values, including undefined object fields and array positions. Codec failures propagate.

See the [catalog integration tests](src/index.integration.test.ts), [Type implementations and tests](src/types/), and [codec implementations and tests](src/codecs/) for concrete examples and runtime contracts.
