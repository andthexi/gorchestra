# @gorchestra/schema-language

Private ESM package for shared Gorchestra schema Types and Rules, separate from the generic validation-only `@gorchestra/schema` framework. It provides the existing common string, number, list, box, tuple, and object Types, the `min` Rule where defined, a matching `Language`, and compiled `s` factories. Compose these factories into Node value contracts or author schemas directly with the generic framework. It does not define protocol, reference, child-request, acquisition, or envelope validation catalogs.

See [the common-language module tests](src/common/index.test.ts) for nested validation and language restore examples.
