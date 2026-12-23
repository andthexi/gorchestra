# @gorchestra/schema-language

Private ESM package for shared Gorchestra schema Types and Rules, separate from the generic validation-only `@gorchestra/schema` framework. It provides the existing common string, number, list, box, tuple, and object Types, the `min` Rule where defined, and the public `language` singleton. Consumers call `language.compile()` and retain the inferred factory map locally. Compose those factories into Node value contracts or author schemas directly with the generic framework. It does not define protocol, reference, child-request, acquisition, or envelope validation catalogs.

See [the language tests](src/language.test.ts) and [the assembly module](src/language.ts) for nested validation and restore examples.
