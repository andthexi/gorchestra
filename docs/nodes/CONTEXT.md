# Nodes and Packages

This context defines the accepted language and relationships for reusable Nodes and explicit package acquisition. The [package module index](../../libs/nodes/README.md) links to implemented usage and contracts.

## Language

**Node**:
A reusable unit of authored executable behavior with optional input, output, domain-error and continuation value contracts and an explicit outcome. A Package exports Nodes; Node phase behavior is separate from host-owned admission and retained execution evidence. A Node can cross acquisition boundaries without retaining its concrete consumer-facing value types, while its precise local type remains unchanged.

**Package**:
A named collection whose version metadata and Nodes are provided by an explicit Source.

**Package Version**:
One exact Source-owned identity within a Package, with plain descriptive metadata. It may contain no Nodes.

**Source**:
An explicit provider of Package, version and Node metadata and of executable Nodes. Only version selection interprets a Source-defined selector; exact Node acquisition preserves the selected version identity. Browsing metadata does not execute Node behavior.

**Node Reference**:
A request naming a Source, Package and Node, with an optional Source-defined selector. It identifies a requested selection, not a resolved version.

**Pinned Node Reference**:
A reference naming the explicit Source, Package, Node and selected exact version used for later acquisition without repeating version selection.

**Node Metadata**:
A Node's lookup name and description, separate from its executable instance.

**Schema**:
A value declaration supplied by [schema-language](../../libs/schema-language/README.md). Node optionally declares input, output, domain-error and continuation Schemas; omission is Node's no-concrete-payload case. [Schema context](../schema/CONTEXT.md) owns validation semantics; [Node usage](../../libs/nodes/src/node/README.md) owns phase integration and field presence.

## Relationships

- **Package → Node**: A Package exports Nodes that supply executable behavior; usages and AST descriptions do not construct alternate Node implementations.
- **Source → Package Version → Node**: A Source provides Package and version metadata, interprets selectors when selecting a version, and retrieves a Node at an exact version and name. Metadata browsing remains separate from Node execution.
- **Node → host**: A Node owns stateless `prepare`, `execute` and `settle` phases; its authored callback is `run`. The host supplies decoded prepared input, explicit start/resume turn data and canonical child lookup, and owns Call/Round admission, encoded retained evidence, wait/schedule resumption and keyed child admission/terminal joins. Child keys are scoped to the parent Call across its Rounds.
- **Node Reference → Pinned Node Reference**: Resolving a request captures the selected version as a separate pinned identity; later exact loading uses that captured identity rather than repeating selection.
- **Node → Schema**: Node delegates declared value validation and forwards its results at its phase/receiving boundaries; it does not implement validation Types/Rules. [Protocol](../../libs/nodes/src/protocol/README.md) and [Source](../../libs/nodes/src/source/README.md) own their respective boundary constraints.
- **Node → child evidence**: Ordinary authored child reads carry receiving output/error expectations. Each read validates and projects values freshly without rewriting the producer's canonical outcome or turning host operation errors into child failures.
- **Host → encoded evidence**: The host encodes for storage and decodes before Node use through the [shared codec boundary](../../libs/schema-language/README.md). Node imposes no plain-JSON-only payload restriction or implicit serialization. Loading evidence does not replay Node validation or authored work.
