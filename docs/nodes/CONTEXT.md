# Nodes and Packages

This context defines the accepted language and relationships for reusable Nodes and explicit package acquisition. The [package module index](../../libs/nodes/README.md) links to implemented usage and contracts.

## Language

**Node**:
A reusable unit of authored executable behavior with optional input, output, domain-error and continuation value contracts and an explicit outcome. A Package exports Nodes; Node phase behavior is separate from host-owned admission and retained execution evidence. A Node can cross acquisition boundaries without retaining its concrete consumer-facing value types, while its precise local type remains unchanged.

**NodeContract**:
A caller-authored declaration of intended input, output and domain-error values for a child call. It does not describe the acquired Node's implementation or continuation. Requests retain serializable Schema descriptions and original input; restoration uses the matching language and explicit resolver dependencies.

**Lifecycle Failure**:
A failed Node lifecycle boundary, distinct from a valid domain-error or pause outcome. It terminates the successful-stage chain without fabricating downstream results.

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
A value declaration supplied by [schema-language](../../libs/schema-language/README.md). Node optionally declares input, output, domain-error and continuation Schemas; omission is Node's no-concrete-payload case. [Schema context](../schema/CONTEXT.md) owns validation semantics; [Node usage](../../libs/nodes/README.md) owns lifecycle integration and processed-result normalization.

## Relationships

- **Package → Node**: A Package exports Nodes that supply executable behavior; usages and AST descriptions do not construct alternate Node implementations.
- **Source → Package Version → Node**: A Source provides Package and version metadata, interprets selectors when selecting a version, and retrieves a Node at an exact version and name. Metadata browsing remains separate from Node execution.
- **Node → host**: Node owns stateless `admit`, `prepare`, `execute`, `fulfill` and `attest` boundaries; its authored callback is `run`. The host supplies original request data, explicit resolver dependencies, successful prior-stage results, direct start/resume turn data and scoped child lookup. It owns Call/Round coordination, encoded evidence, pause resumption and terminal joins. A lifecycle failure ends the chain through the host's failure path; a fulfilled pause suspends rather than entering terminal attestation. Child keys remain scoped to the parent Call across its Rounds.
- **Node Reference → Pinned Node Reference**: Metadata resolution captures the selected version as a separate pinned identity; checking an existing pin must preserve its exact version. Resolution does not establish Node existence or acquisition. Later exact loading uses the captured identity rather than repeating selection.
- **Node → Schema**: Node delegates declared value validation to the [schema language](../../libs/schema-language/README.md) and forwards authoritative successful results. Omitted declarations forbid concrete payloads; missing and explicitly undefined fields may normalize in processed results, and outer outcome projection may discard undeclared envelope fields. [Node usage](../../libs/nodes/README.md) and [resolution](../../libs/nodes/src/resolution/index.ts) own their introduced boundary contracts.
- **NodeContract → Node values**: Caller input validation at admission precedes the Node's independent preparation. Node fulfillment uses its own Schemas, while terminal attestation applies the caller's output/domain-error contract without overwriting the fulfilled outcome. Reference preflight checks shape and version metadata without acquiring the Node or comparing declarations.
- **Node → authored run**: The authored RunContext is derived from execution context. It exposes prepared input, explicit turn and child lookup without exposing raw request data, resolver dependencies or earlier-stage records.
- **Node → child evidence**: The host supplies committed caller-contract results through scoped lookup. Authored reads delegate without repeating validation; lookup errors remain distinct from domain outcomes and lifecycle failures. Successful terminal paths attest before becoming available, while lifecycle failures become terminal through the separate failure path.
- **Host → encoded evidence**: The host retains original raw request/outcome evidence separately from processed projections and encodes it losslessly through the [codec boundary](../../libs/schema-language/README.md#codecs). Node imposes no plain-JSON-only payload restriction or implicit serialization. Recovery reuses committed evidence without replaying validation or authored effects.
