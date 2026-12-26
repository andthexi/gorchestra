# InMemorySource context

InMemorySource provides the shared [Source boundary](../../nodes/CONTEXT.md) from a caller-supplied catalog. Packages contain opaque version identities; each version contains named executable Nodes and descriptions. Catalog acquisition retains supplied Node identities and remains separate from authored execution.

Every catalog Package contains a version, while a version may have no Nodes and the catalog may be empty. The last registered version in catalog enumeration order is the default selection; an explicit selector identifies an exact catalog version. Exact Node acquisition does not select a replacement version.

The [provider README](../../../libs/sources/inmemory/README.md) owns catalog admission, defaults and lookup usage. Shared result contracts and resolver behavior remain with [Source](../../../libs/nodes/src/source/README.md) and [NodeResolver](../../../libs/nodes/src/resolver/README.md).
