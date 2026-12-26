# Schema Framework

Schema is a reusable building block for authoring validation languages, executing value contracts, and reconstructing authored Schemas. Successful validator outputs are authoritative. Package usage and limits are documented in [`@gorchestra/schema`](../../libs/schema/README.md). [Guarantee knowledge](#guarantee-knowledge) explains authored output-compatibility proofs.

## Language

**Schema framework**: A reusable authoring and validation framework for defining schema languages and validating values. Authored validators may transform values; the framework adds no implicit payload transformation or built-in Gorchestra Type or Rule catalog.

**Language**: A registry of named Types and explicitly keyed codecs. It exposes typed Schema-authoring factories and reconstructs authored Schemas from recipes using its registered definitions.

**Codec**: An author-provided synchronous encoder/decoder selected at an owning storage or transport boundary. Codec routing is explicit and separate from Schema validation, description, and reconstruction.

**Argument**: A descriptor of one ordered definition parameter, with independent runtime-value and reconstruction-payload types. Its optionality permits positional omission; it does not imply that an explicitly supplied undefined value is accepted. Parameters may contain child Schemas or composed containers.

**Guarantee**: Authored knowledge that establishes compatibility between possible successful outputs and required acceptance. A reusable proof compiler binds construction arguments into comparison behavior or exhaustive finite output knowledge; it does not infer knowledge from validators or match Schema identities.

**ExecutionContext**: The generic synchronous/asynchronous execution mode and mapping engine. It admits declared work before invoking it and rejects unsupported asynchronous execution without starting that work.

**ValidationContext**: An ExecutionContext specialised for validation results, errors and child validation. Validation behavior reuses the common execution engine rather than maintaining a second mode implementation.

**Validator**: A reusable compiler with declared execution capability and optional authored Guarantee knowledge. Binding its validation arguments produces a value-check function whose successful output is authoritative and whose returned failures carry structured paths and messages. The Guarantee definition shares the construction arguments but has its own proof subject and is bound independently.

**Rule**: A reusable constraint definition with declared Arguments and optional authored output knowledge. Authoring binds it into a named Use rather than a Schema; its Guarantee remains owned by the inherited Validator.

**Type**: A reusable value definition with declared Arguments, optional authored output knowledge and a registry of compatible Rule definitions. Authoring creates a Schema with the Type's bound validator as its base and the registered Rules available for composition. Primitive binding uses the definition's declared capability; composite binding uses an explicit author-provided policy to declare each bound validator's capability.

**Use**: One executable bound validator with its arguments, identity, declared capability, authored metadata and optional bound proof knowledge. It owns validation, assertion and required-side guarantee comparison and describes itself as a reconstruction recipe. Proof-subject typing records the information its knowledge accepts without restricting ordinary validation.

**Schema**: A Use that also composes ordered Uses into a complete value contract. It owns remaining composition availability and aggregate execution capability; a complete Schema may itself be used as a bound unit in another Schema.

## Relationships

- **Consumers → Schema framework**: Consumers author their own Types, Rules, and codecs and select the value boundaries at which validation or serialization runs. The framework owns generic authoring, execution, and reconstruction; it does not depend on consumer catalogs or application protocols.
- **Language → Codec**: A Language routes explicit codec selections to authored serializers. Encoding and decoding are separate from value validation and Schema reconstruction.
- **Language → Type → Schema**: Language registration supplies Type identity and exposes its complete authoring signature. Each Type's Rule registry supplies the identities and factories available on an authored Schema. Composite binding policies remain attached to Type definitions through metadata copies and reconstruction; the framework does not infer capability from Argument contents.
- **Rule → Use**: Authoring binds declared Arguments and a validator without executing value validation. Definition metadata and authored Use metadata are separate; attaching a Use does not overwrite the parent Schema's metadata.
- **Schema → Use**: The base validator runs first. Base failure skips attached Uses; otherwise every attached Use receives the latest successful value in authored order. A failed Use contributes errors without replacing that value or skipping later Uses. Returned errors are merged by path; thrown exceptions remain distinct from returned failures.
- **Rule/Type → Guarantee**: Definitions supply acceptance-compatible proof knowledge with the same construction arguments as their complete authoring signature. Metadata copies preserve identity, while descriptions and reconstruction recipes omit executable knowledge. Primitive and composite Type binding preserve the definition independently of validation capability; transporting knowledge does not execute its compiler.
- **Use → Guarantee**: Binding compiles optional knowledge once with the exact supplied construction arguments. Copies preserve private bound proof identity; only comparison methods are public, and descriptions omit executable knowledge. Comparison requires compatible provided proof subjects, injects complete required admission in an explicit mode and never executes provided validation. Missing knowledge or nonliteral proof success does not establish compatibility.
- **Validator → Guarantee**: A Validator may own an authored proof definition without compiling or executing it during construction or validation compilation. Declared Validator capability describes value validation, not proof execution mode; optional knowledge is separate from the bound validation handle.
- **Guarantee → ExecutionContext**: Bound proof behavior uses the selected generic execution mode. Required admission is supplied by its owner rather than loaded through a dependency on validation-specific contracts; authored output knowledge remains separate from value validation.
- **ValidationContext → ExecutionContext**: Validation retains result construction, path-error merging and child validation while inheriting generic mode, mapping and guarded execution. The execution foundation does not depend on validation-specific contracts.
- **Schema → execution**: Capability comes from the base validator's declaration and attached Uses, not from Argument contents or available but unapplied factories. Only known synchronous contracts admit synchronous execution. Runtime guards reject declared async work and undeclared thenables without retrying validators; child execution follows the selected validation context.
- **Argument → Language**: Custom Argument restoration receives the full Language so it can reconstruct child Schemas and use other language capabilities needed by extensions. Reconstruction restores supplied arguments, ordered Uses, and authored metadata without executing value validators or implicitly invoking codecs.

## Guarantee knowledge

### Output compatibility

For provided and required value contracts, a guarantee establishes:

```text
outputs(provided) ⊆ acceptedValues(required)
```

Every possible successful value returned by provided must be accepted by required. The compared value is the authoritative output, including authored transformations, not necessarily the original input. This does not promise that provided always succeeds; validation failures are not successful outputs. Accepted-input inclusion alone is insufficient when validation transforms values.

A true proof establishes compatibility. False means it has not been established: a proof may identify a rejected output or lack enough knowledge. Arbitrary validator code, TypeScript return types, matching names, equal arguments and samples do not establish exhaustive knowledge automatically. Authors own the meaning and completeness of their proofs.

### Definitions and finite knowledge

A Guarantee stores a proof-producing compiler; binding construction arguments produces reusable comparison behavior. The author chooses the comparison subject and its semantics. Comparison and finite knowledge use the same compiler form, without runtime strategy tags or an evidence registry. Compilation is separate from value validation and does not implicitly validate or normalise arguments.

Finite knowledge covers all possible successful provided outputs for the bound provided construction arguments. It is not a sample set or a caller-maintained output summary. Its bound proof asks an owner-supplied acceptance callback about the domain rather than returning that domain for consumers to assemble proofs themselves. Reusing a proof with another acceptance callback or execution mode does not recompute its captured domain.

Values are checked sequentially in either mode, preserving identity, order, duplicates and sparse positions. Rejection stops the proof before later values are read. An explicitly empty domain succeeds without invoking acceptance because there are no successful outputs to reject; unknown knowledge must never be represented as an empty domain. A base domain cannot automatically describe final outputs after additional filters or transformations.

### Execution and framework boundary

Proofs share the generic ExecutionContext instead of depending on validation-specific results or errors. Proof execution receives an explicit context; mode is selected before asynchronous work starts. Declared async work is rejected in synchronous mode before its thunk is invoked or its Promise is created; thenable detection is only a fallback for undeclared behavior. Synchronous checks remain immediate, and asynchronous checks permit awaited acceptance without scheduling finite checks concurrently.

Compiler and acceptance exceptions propagate unchanged without retries. Promise rejections do not become false proofs, and truthy non-boolean results do not establish success. Executable knowledge is not a reconstruction or transport format.

Use owns synchronous and asynchronous comparison. The synchronous entrypoint checks required capability before proof or validation execution; the asynchronous entrypoint admits either required capability in async mode. Provided capability does not choose proof mode. Schema inherits comparison but, as a provided contract, refuses inherited base proof knowledge after any attached Uses because final outputs may differ; no general transformed-domain composition is inferred.

Guarantee itself does not inspect validators, match Schema identities, or perform Schema comparison. Its owner must establish that knowledge covers the complete provided output contract and supply the complete required admission behavior. Exact primitive contracts live in [source](../../libs/schema/src/guarantees.ts); public examples and current integration limits live in the [package README](../../libs/schema/README.md#standalone-guarantee-knowledge).

## Architectural decisions

- [Unified validator compilation](adr/2026-12-23-0729-unified-validator-compilation.md) records framework-owned binding, complete generic authoring signatures, and authoritative result propagation. Package READMEs document implemented usage and limits.
