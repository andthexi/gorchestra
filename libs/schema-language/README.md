# @gorchestra/schema-language

`@gorchestra/schema-language` is the private package for shared Gorchestra Types, Rules, and codecs, separate from the generic `@gorchestra/schema` framework. It provides the common string, number, list, box, tuple, and object Types, the `min` Rule where defined, and a public `language` singleton with inferred compiled factories `s`. The language registers explicit `json` and `devalue` codecs; select a key for encoding, while decoding routes by the recorded key and returns `unknown`. Composite Types incorporate successful child outputs and retain complete nested errors and paths. This package defines no protocol, reference, child-request, acquisition, or envelope validation catalog.

`Type.from` definitions keep their internal validator callbacks private. Register Types in a `Language` and use its compiled factories, which supply the registered Type name to Schema descriptions; standalone Schemas are created with `Schema.from(type, validator)`.

JSON uses native `JSON.stringify` and `JSON.parse` behavior and rejects a root `undefined`; devalue preserves supported richer values, including `undefined` in object properties and array positions. Codec errors propagate. Codecs do not run during schema construction, description, restoration, or validation.

Schema descriptions are structured AST values. Transport them with an explicitly selected codec, then restore them with the receiving Language. See the [language tests](src/language/index.test.ts) and the JSON and devalue codec implementations and tests in `src/codecs/`.
