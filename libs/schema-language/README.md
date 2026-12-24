# @gorchestra/schema-language

`@gorchestra/schema-language` is the private package for shared Gorchestra schema Types and Rules, separate from the generic `@gorchestra/schema` framework. It provides the existing common string, number, list, box, tuple, and object Types, the `min` Rule where defined, and the public `language` singleton with its inferred compiled factory map `s`. Each factory creates an authored Schema; composite Types incorporate successful child output values and retain complete nested errors and paths. Compose the factories into Node value contracts or author schemas directly with the generic framework. It does not define protocol, reference, child-request, acquisition, or envelope validation catalogs.

`Type.from` definitions keep their internal validator callbacks private. Register Types in a `Language` and use its compiled factories, which supply the registered Type name to Schema descriptions; standalone Schemas are created with `Schema.from(type, validator)`.

## Validation output contract

Successful validation of a non-primitive value must return a new container, never the submitted object or array, even when no child value changes. Box and Object always construct new objects; List and Tuple always construct new arrays. Populate declared fields and array positions with the child Schemas' returned values without mutating the input. Primitive values need no explicit copy because they have no mutable object identity.

Box and Object retain extra own properties, property descriptors, and the input prototype. List and Tuple validate every index, including holes as `undefined`, and place each successful child output into an own array element; do not use native `.map()` in a way that skips holes. Preserve complete child errors and their field/index paths.

This is a container-copy contract, not an arbitrary deep-clone guarantee: declared children supply their own outputs, while unrelated extra property values may still share references with the input.
