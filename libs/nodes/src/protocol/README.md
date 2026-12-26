# Protocol

Protocol owns shared Node references, child-request syntax and exact-record admission. [Node](../node/README.md) owns outcome variants and its response to protocol refusal; [Source](../source/README.md) owns provider result envelopes.

- A free `NodeReference` names Source, Package and Node, with an optional selector and no version.
- A `PinnedNodeReference` names an exact version and has no selector. Free and pinned fields cannot be mixed, including explicit undefined on a forbidden field.
- A child request contains a free or pinned reference and optional decoded `input`.
- Child collections are nonempty plain/null-prototype records of enumerable string-keyed data properties. Keys/identifiers must be nonblank and are not normalized.
- Exact records reject unexpected own properties and malformed descriptors before branch processing. Supplied native branches retain responsibility for their value processing; Protocol does not add value transformations.

`JSONValue` remains available for existing wire consumers. It is not a constraint on decoded Node payloads.

`index.test.ts` owns reference/child dictionary variations and exact-record constraints. Consumers test their handling of admission/refusal, not this matrix again.
