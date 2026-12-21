# InMemorySource context

InMemorySource is a caller-supplied catalog adapter for the shared Nodes Source boundary. Packages contain opaque version keys, and versions contain named established Node instances with separate descriptions. Omitted descriptions default to empty strings. Every Package has at least one version; a version may have no Nodes, and the Source catalog may be empty. The last own enumerable version key in JavaScript object-key order is the advertised default and omitted-selector choice; a supplied selector matches an own version key exactly. Exact Node acquisition never selects a replacement version. Catalog validation/defaulting preserves Node identities, and metadata browsing does not execute Nodes. Callers keep catalog data and instances stable after handoff.

The package exports `InMemorySource` and its catalog input type. See the [implemented package usage](../../../libs/sources/inmemory/README.md) and the shared [Nodes context](../../nodes/CONTEXT.md).
