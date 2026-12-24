# Nodes and Packages

This context defines the accepted language and relationships for reusable Nodes and explicit package acquisition. The [package README](../../libs/nodes/README.md) owns implementation status and usage.

## Language

**Node**:
A reusable unit of authored executable behavior with a defined input, outcome and optional continuation or child requests. A Package exports Nodes; Node phase behavior is separate from host-owned admission and retained execution evidence.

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

**AnyNode**:
An erased type for a heterogeneous Node value crossing Source, resolver, and provider-catalog boundaries. Precise Nodes constructed with `Node.from` assign directly to `AnyNode`; this does not widen their inferred local type. Runtime admission continues to use Valleyed's native `v.instanceOf(Node)` check.

**Schema**:
A reusable value validator. Node input, output, domain-error, and continuation contracts use Schemas whose successful returned values are authoritative and may differ from submitted values; phases pass those values forward using the existing declared value types. The generic framework and Gorchestra's shared Types and Rules are separate packages.

## Relationships

- **Package → Node**: A Package exports Nodes that supply executable behavior; usages and AST descriptions do not construct alternate Node implementations.
- **Source → Package Version → Node**: A Source provides Package and version metadata, interprets selectors when selecting a version, and retrieves a Node at an exact version and name. Metadata browsing remains separate from Node execution.
- **Node → host**: A Node owns stateless `prepare`, `execute` and `settle` phases; its authored callback is `run`. The host supplies structural contexts and owns Call/Round admission, retained evidence, wait/schedule resumption and keyed child admission/terminal joins. Child keys are scoped to the parent Call across its Rounds.
- **Node Reference → Pinned Node Reference**: Resolving a request captures the selected version as a separate pinned identity; later exact loading uses that captured identity rather than repeating selection.
- **Node → Schema**: A Node declares Schemas for its four value contracts. Valleyed remains in use for protocol, acquisition, child-request, and outcome-envelope validation.
