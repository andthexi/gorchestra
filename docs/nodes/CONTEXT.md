# Nodes and Packages

This context defines the accepted language and relationships for reusable Nodes and explicit package acquisition. The [package README](../../libs/nodes/README.md) owns implementation status and usage.

## Language

**Node**:
A reusable unit of authored executable behavior with a defined input, outcome and optional continuation or child requests. A Node is established and exported by a Package; its phase behavior is separate from host-owned admission and retained execution evidence.

**Package**:
A named, versioned collection of established Nodes made available together. A Package is selected and loaded through an explicit Source.

**Source**:
An explicit provider boundary for selecting a Package version and retrieving that exact version. A Source owns its selection and version vocabulary.

**Node Reference**:
A request naming a Source, Package and Node, with an optional Source-defined selector. It identifies a requested selection, not a resolved version.

**Pinned Node Reference**:
A Node Reference whose selected version is captured explicitly. It preserves the identity needed to request that exact Package version later.

## Relationships

- **Package → Node**: A Package exports the established Nodes that supply executable behavior; usages and AST descriptions do not construct alternate Node implementations.
- **Source → Package**: A Source selects a Package version for a request and retrieves a Package by exact version; selection provenance remains explicit.
- **Node → host**: A Node owns stateless `prepare`, `execute` and `settle` phases; its authored callback is `run`. The host supplies structural contexts and owns Call/Round admission, retained evidence, wait/schedule resumption and keyed child admission/terminal joins. Child keys are scoped to the parent Call across its Rounds.
- **Node Reference → Pinned Node Reference**: Resolving a request captures the selected version as a separate pinned identity; later exact loading uses that captured identity rather than repeating selection.
