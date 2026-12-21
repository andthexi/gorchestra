# Nodes and Packages

This context defines the accepted language and relationships for reusable Nodes and explicit package acquisition. The [package README](../../libs/nodes/README.md) owns implementation status and usage.

## Language

**Node**:
A reusable unit of authored executable behavior with a defined input, outcome and optional continuation or child requests. A Node is established and exported by a Package; its phase behavior is separate from host-owned admission and retained execution evidence.

**Package**:
A named collection whose version metadata and established Nodes are provided by an explicit Source.

**Package Version**:
One exact Source-owned identity within a Package, with plain descriptive metadata. It may contain no Nodes.

**Source**:
An explicit provider of Package, version and Node metadata and of established executable Nodes. Only version selection interprets a Source-defined selector; exact Node acquisition preserves the selected version identity. Browsing metadata does not execute Node behavior.

**Node Reference**:
A request naming a Source, Package and Node, with an optional Source-defined selector. It identifies a requested selection, not a resolved version.

**Pinned Node Reference**:
A reference naming the explicit Source, Package, Node and selected exact version used for later acquisition without repeating version selection.

**Node Metadata**:
A Node's lookup name and description, separate from its executable instance.

## Relationships

- **Package → Node**: A Package exports the established Nodes that supply executable behavior; usages and AST descriptions do not construct alternate Node implementations.
- **Source → Package Version → Node**: A Source provides Package and version metadata, interprets selectors when selecting a version, and retrieves an established Node at an exact version and name. Metadata browsing remains separate from Node execution.
- **Node → host**: A Node owns its local preparation, execution and outcome processing behavior. The host supplies structural contexts and owns admission, retained evidence and coordination of child requests.
- **Node Reference → Pinned Node Reference**: Resolving a request captures the selected version as a separate pinned identity; later exact loading uses that captured identity rather than repeating selection.
