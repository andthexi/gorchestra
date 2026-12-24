import type { Infer, Schema, ValidationError } from '@gorchestra/schema'

import type { ChildRequest, JSONCompatible, NodeReference, PinnedNodeReference } from '../protocol/index.js'
import type { ResolutionError } from '../resolver/index.js'

export type { ChildRequest, ValidationError }
export type ContractSchema = Schema<unknown, unknown>
export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }
export type NodeValidationFailure = {
	code: 'validation'
	boundary: 'input' | 'output' | 'error' | 'continuation'
	errors: ValidationError[]
}
export type FailureDetails =
	| NodeValidationFailure
	| { code: 'execution'; phase: 'prepare' | 'execute' | 'settle' }
	| { code: 'child-duplicate'; keys: string[] }
	| { code: 'child-resolution'; failures: { key: string; node: NodeReference; cause: ResolutionError }[] }
	| { code: 'resolution'; node: PinnedNodeReference; cause: ResolutionError }
	| { code: 'interrupted' }
export type ExecutionFailure = { status: 'failure'; error: FailureDetails }
export type Pause<Continuation> = {
	status: 'pause'
	continuation: Continuation
	pause:
		| { type: 'wait' }
		| { type: 'schedule'; duration: number }
		| { type: 'call'; children: Record<string, ChildRequest> }
}
export type ChildOutcome = { status: 'pending' } | TerminalNodeOutcome<ContractSchema, ContractSchema | undefined>
export type ChildOutcomeError =
	| { type: 'storage' }
	| { type: 'claim-lost' }
	| { type: 'not-found'; target: { type: 'child'; parent: string; key: string } }
export interface PreparationContext {
	getInput(): unknown
}
export interface SettlementContext {
	getOutput(): unknown
}
export interface ExecutionContext<Input, Continuation extends ContractSchema | undefined = undefined> {
	getInput(): Input
	getTurn(): Continuation extends ContractSchema
		? { type: 'start' } | { type: 'resume'; continuation: Infer<Continuation> }
		: { type: 'start' }
	getChildOutcome(key: string): Promise<Result<ChildOutcome, ChildOutcomeError>>
}
export type Success<Value> = { status: 'success'; value: Value }
export type DomainError<Value> = { status: 'error'; error: Value }
export type NodeOutcome<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> =
	| Success<Infer<Output>>
	| (Error extends ContractSchema ? DomainError<Infer<Error>> : never)
	| ExecutionFailure
	| (Continuation extends ContractSchema ? Pause<Infer<Continuation>> : never)
export type RawNodeOutcome<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> = NodeOutcome<Output, Error, Continuation>
export type SettledNodeOutcome<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> = NodeOutcome<Output, Error, Continuation>
export type TerminalNodeOutcome<Output extends ContractSchema, Error extends ContractSchema | undefined> = Extract<
	SettledNodeOutcome<Output, Error, undefined>,
	{ status: 'success' | 'error' | 'failure' }
>
export type PreparedNodeInput<Input extends ContractSchema | undefined> = Input extends ContractSchema
	? { status: 'success'; input: Infer<Input> } | { status: 'failure'; error: FailureDetails }
	: { status: 'success' }
export type ValidatedSchema<SchemaType extends ContractSchema> =
	JSONCompatible<Infer<SchemaType>> extends true ? SchemaType : never
export type NodeDefinition<
	Output extends ContractSchema,
	Input extends ContractSchema | undefined,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> = {
	output: ValidatedSchema<Output>
	run(
		this: void,
		context: ExecutionContext<Input extends ContractSchema ? Infer<Input> : undefined, Continuation>,
	): RawNodeOutcome<Output, Error, Continuation> | Promise<RawNodeOutcome<Output, Error, Continuation>>
} & (Input extends ContractSchema ? { input: ValidatedSchema<Input> } : { input?: never }) &
	(Error extends ContractSchema ? { error: ValidatedSchema<Error> } : { error?: never }) &
	(Continuation extends ContractSchema ? { continuation: ValidatedSchema<Continuation> } : { continuation?: never })
