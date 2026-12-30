# @gorchestra/schema-language

`@gorchestra/schema-language` is the private ESM package for concrete Gorchestra Types, Rules, and codecs. `language` registers the catalog, and `s` provides its factories. The reusable API is documented by [`@gorchestra/schema`](../schema/README.md).

## Consumer types

The runtime facade exports only `language` and `s`, not framework constructors. `Schema<Value>` is the async-safe native consumer view, while `SyncSchema<Value>` is the known-sync view and assigns to it. These views retain the same instances; concrete factories keep their own inference. `SchemaValue`, `ValidationResult`, `ValidationError` and `ValidationPathError` are explicitly available as types.

`NodeReference` and `PinnedNodeReference` are exported data types for the catalog's reference validation. Their TypeScript fields are mutually exclusive; the runtime factories below validate and project the selected reference shape.

`Schema<Value>` callers use the universal async entry points; its widened capability does not make synchronous methods callable. The [Schema framework](../schema/README.md) owns execution and validation semantics.

```ts
import { s } from '@gorchestra/schema-language'
import type { Schema, SyncSchema } from '@gorchestra/schema-language'

const text: SyncSchema<string> = s.string()
const input: Schema<string> = text
await input.assertAsync('Ada')
```

## Usage

```ts
import { s } from '@gorchestra/schema-language'

const schema = s.object({
	name: s.string().min(2, 'Name is too short'),
	kind: s.is('person'),
	role: s.in(['reader', 'writer']),
	active: s.boolean(),
	empty: s.null(),
	missing: s.undefined(),
	optionalName: s.optional(s.string()),
	defaultName: s.default(s.string(), 'Ada'),
	nullableName: s.nullable(s.string()),
	nullishName: s.nullish(s.string()),
	scores: s.record(s.string(), s.number()),
	tags: s.list(s.string()).min(1),
	location: s.tuple([s.string(), s.number().gte(0).int()] as const),
})

schema.assert({
	name: 'Ada',
	kind: 'person',
	role: 'reader',
	active: true,
	empty: null,
	missing: undefined,
	optionalName: undefined,
	defaultName: undefined,
	nullableName: null,
	nullishName: 'Ada',
	scores: { math: 98 },
	tags: ['math'],
	location: ['London', 37],
})
```

Discriminate selects one Schema using an object’s discriminant:

```ts
const event = s.discriminate('kind', {
	person: s.object({ kind: s.is('person'), name: s.string() }),
	score: s.object({ kind: s.is('score'), points: s.number() }),
})

event.assert({ kind: 'person', name: 'Ada' })
event.assert({ kind: 'score', points: 98 })
```

Or tries alternatives when no discriminant is available:

```ts
const nameOrScores = s.or([s.object({ name: s.string() }), s.list(s.number())])

nameOrScores.assert({ name: 'Ada' })
nameOrScores.assert([98, 87])

const result = nameOrScores.validate({ name: 42 })
if (!result.valid) {
	console.log(result.error.errors)
	// [
	//   { path: ['$or', 0, 'name'], messages: ['is not a string'] },
	//   { path: ['$or', 1], messages: ['is not an array'] },
	// ]
}
```

## Types and Rules

| Factory                          | Concrete validation                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `string(message?)`               | Primitive strings, without implicit trimming.                                                                            |
| `number(message?)`               | Finite primitive numbers, without coercion.                                                                              |
| `boolean(message?)`              | Primitive `true` or `false`.                                                                                             |
| `null(message?)`                 | Only `null`, not `undefined`.                                                                                            |
| `undefined(message?)`            | Only JavaScript `undefined`, returned unchanged; rejects `null` and all concrete values.                                 |
| `unknown<Value = unknown>()`     | Any JavaScript value, returned unchanged. The generic sets an unchecked output type; it does not validate Value.         |
| `optional(schema)`               | Accepts `undefined` or validates with the child schema; the output type includes `undefined`.                            |
| `nullable(schema)`               | Accepts `null` or validates with the child schema; the output type includes `null`.                                      |
| `nullish(schema)`                | Accepts `null`, `undefined`, or validates with the child schema; the output type includes both sentinels.                |
| `default(schema, defaultValue)`  | Uses a string, finite number, boolean, or null default only when input is `undefined`, then validates it with the child. |
| `record(keySchema, valueSchema)` | Validates own enumerable string keys and values, applies validated key outputs, and rejects key collisions.              |
| `discriminate(key, schemas)`     | Requires an own string discriminant matching an own Schema entry, then validates the whole object with that Schema.      |
| `or(schemas)`                    | Tries Schemas in array order and returns the first successful output; all failures retain branch-prefixed diagnostics.   |
| `is(expected, message?)`         | One string, number, boolean, or null constant, compared with `===`; infers its singleton Value.                          |
| `in(values, message?)`           | Any listed constant, compared with `===`; infers the member union. An empty list always fails and has Value `never`.     |
| `list(element)`                  | An array whose indexed items satisfy the element contract.                                                               |
| `tuple(elements)`                | An array matching the declared positional contracts and exact length.                                                    |
| `object(fields)`                 | A non-null, non-array object whose declared fields satisfy their contracts.                                              |
| `node()`                         | Free or pinned reference shape, selected by an own `version` key; nonblank identity fields and optional selector.        |
| `pinnedNode()`                   | Pinned reference shape with a required nonblank exact version. No metadata lookup or code acquisition.                   |

Node and PinnedNode validate only reference data. Node delegates to the pinned shape when the original object has an own `version` key, otherwise to the free shape, and never retries another shape after failure. Both preserve the selected Object Schema's projections and diagnostics; extra fields are discarded. Their synchronous factories describe and restore through the catalog without a resolver. These shape checks do not establish version or Node existence, and they do not replace NodeContract's resolver-bound validation.

Is and In preserve matching inputs; positive and negative zero compare equal. `min(minimum, message?)`, `max(maximum, message?)`, and `has(length, message?)` are available on strings and lists; they require lengths of at least `minimum`, at most `maximum`, and exactly `length`, respectively. Number supports `gt(threshold, message?)`, `gte(threshold, message?)`, `lt(threshold, message?)`, and `lte(threshold, message?)`. `int(message?)` accepts finite integer-valued numbers using `Number.isInteger`.

Record also exposes `.nonEmpty()`. It requires at least one own enumerable string-keyed entry in the validated Record output and otherwise reports `must not be empty`. Entries whose value is undefined count; inherited, symbol-only and non-enumerable properties do not. The Rule preserves the Record value type and returned value. Object does not expose this Rule.

All concrete Types and Rules currently declare `Guarantee.none()`, so this catalog supplies no proof knowledge for compatibility comparisons. See the [Schema framework documentation](../schema/README.md) for Guarantee semantics.

Object, List, Record, and Tuple return fresh ordinary containers of validated fields/items. Object projects only declared fields; Record validates each own enumerable string-keyed entry; arrays contain only validated indexed items. Extras, symbols, source prototypes, property attributes, and frozen/sealed/non-extensible state are not copied. Declared accessors are read once per input snapshot; array holes are validated as `undefined`. No preservation option is exposed.

Discriminate rejects null, arrays, and other non-objects. The discriminant must be an own property; inherited properties do not select a variant. Its value must be a string, without coercion, naming an own entry in the Schema record. Missing, non-string, or unknown discriminants produce diagnostics at `[key]`. Only the selected Schema runs; its output and diagnostic paths are preserved, with no additional projection or discriminant reinsertion. The output type is the union of registered Schema outputs. The Type is async when any registered Schema is async, even if a particular input selects a sync variant. An empty Schema record accepts no inputs. Variant records use [Schema Argument binding](../schema/README.md#arguments-and-reconstruction); the current binding does not preserve literal `__proto__` entries, so they cannot select a variant. Explicit `constructor` and empty-string entries are supported.

Or validates each alternative against the original input, not another alternative’s intermediate output. The first success returns its authoritative output, discards earlier diagnostics, and prevents later alternatives from running. Returned failures advance to the next alternative; thrown exceptions and rejections propagate instead. Output inference is the union of child Schema outputs, and async capability accounts for all alternatives, including those a particular input may not reach. An empty array has Value `never` and fails with a root `does not match any schema` diagnostic.

When every alternative fails, Or prefixes each diagnostic with `['$or', branchIndex, ...childPath]`. Branch indexes are zero-based; errors stay in branch order, and identical child paths from different branches do not merge. A branch returning failure without diagnostics receives `['$or', branchIndex]` with `does not match this schema`. Parent composites add their normal field/index prefixes, and nested Or Types add further `$or`/index pairs. These synthetic segments describe validation branches, not literal object properties or array positions; the existing Schema error shape remains unchanged.

## Codecs

The catalog registers [`json`](src/codecs/json.ts) and [`devalue`](src/codecs/devalue.ts). JSON uses native stringify/parse behavior: it rejects a root `undefined`, omits undefined object fields, and encodes undefined array positions as null. Devalue preserves supported richer values, including undefined fields and sparse array positions.

For execution methods, capability, metadata, Argument binding, descriptions/restoration, and codec selection, see the [Schema framework documentation](../schema/README.md).
