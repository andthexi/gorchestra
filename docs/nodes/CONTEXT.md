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

**Schema**:
A reusable value validator. Node input, output, domain-error, and continuation contracts use Schemas without transforming the submitted value; raw and processed payloads retain the same value type. The generic framework and Gorchestra's shared Types and Rules are separate packages.

## Relationships

- **Package → Node**: A Package exports the established Nodes that supply executable behavior; usages and AST descriptions do not construct alternate Node implementations.
- **Source → Package**: A Source selects a Package version for a request and retrieves a Package by exact version; selection provenance remains explicit.
- **Node → host**: A Node owns its local preparation, execution and outcome processing behavior. The host supplies structural contexts and owns admission, retained evidence and coordination of child requests.
- **Node Reference → Pinned Node Reference**: Resolving a request captures the selected version as a separate pinned identity; later exact loading uses that captured identity rather than repeating selection.
- **Node → Schema**: A Node declares Schemas for its four value contracts. Valleyed remains in use for protocol, acquisition, child-request, and outcome-envelope validation.
