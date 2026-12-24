# @gorchestra/schema-language

`@gorchestra/schema-language` is the private package for shared Gorchestra schema Types and Rules, separate from the generic `@gorchestra/schema` framework. It provides the existing common string, number, list, box, tuple, and object Types, the `min` Rule where defined, and the public `language` singleton with its inferred compiled factory map `s`. Each factory creates an authored Schema; composite Types incorporate successful child output values and retain complete nested errors and paths. Compose the factories into Node value contracts or author schemas directly with the generic framework. It does not define protocol, reference, child-request, acquisition, or envelope validation catalogs.

`Type.from` definitions keep their internal validator callbacks private. Register Types in a `Language` and use its compiled factories, which supply the registered Type name to Schema descriptions; standalone Schemas are created with `Schema.from(type, validator)`.
