# @gorchestra/schema-language

Private ESM package for shared Gorchestra schema Types and Rules, separate from the generic validation-only `@gorchestra/schema` framework. It provides the existing common string, number, list, box, tuple, and object Types, the `min` Rule where defined, and the public `language` singleton with its inferred compiled factory map `s`. Each factory creates an authored Schema. Compose those factories into Node value contracts or author schemas directly with the generic framework. It does not define protocol, reference, child-request, acquisition, or envelope validation catalogs.

The catalog uses `Type.from` with Validator-returning definition callbacks; the framework produces Schemas with the declared Rule methods. Composite validators preserve complete nested errors and their paths. See [the language tests](src/language/index.test.ts) and [the assembly module](src/language/index.ts) for precise authoring, nested validation and restore examples.
