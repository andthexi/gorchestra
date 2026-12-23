import type { Pipe, PipeInput, PipeOutput } from 'valleyed'

import type { ChildRequest, JSONCompatible, NodeReference, PinnedNodeReference } from '../protocol/index.js'
import type { ResolutionError } from '../resolver/index.js'

export type { ChildRequest } from '../protocol/index.js'

export type ContractPipe = Pipe<unknown, unknown>

export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }

export type FailureDetails =
	| {
			code: 'validation'
			boundary: 'input' | 'output' | 'error' | 'continuation'
			issues: { path?: string; message: string }[]
	  }
	| { code: 'execution'; phase: 'prepare' | 'execute' | 'settle' }
	| { code: 'child-duplicate'; keys: string[] }
	| { code: 'child-resolution'; failures: { key: string; node: NodeReference; cause: ResolutionError }[] }
	| { code: 'resolution'; node: PinnedNodeReference; cause: ResolutionError }
	| { code: 'interrupted' }

export type Success<Value> = { status: 'success'; value: Value }
export type DomainError<Value> = { status: 'error'; error: Value }
export type ExecutionFailure = { status: 'failure'; error: FailureDetails }
export type Pause<Continuation> = {
	status: 'pause'
	continuation: Continuation
	pause:
		| { type: 'wait' }
		| { type: 'schedule'; duration: number }
		| { type: 'call'; children: Record<string, ChildRequest> }
}
export type ChildOutcome =
	{ status: 'pending' } | TerminalNodeOutcome<Pipe<unknown, unknown>, Pipe<unknown, unknown> | undefined>
export type ChildOutcomeError =
	| { type: 'storage' }
	| { type: 'claim-lost' }
	| { type: 'not-found'; target: { type: 'child'; parent: string; key: string } }

export type NodeOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> =
	| Success<PipeInput<OutputPipe>>
	| (ErrorPipe extends ContractPipe ? DomainError<PipeInput<ErrorPipe>> : never)
	| ExecutionFailure
	| (ContinuationPipe extends ContractPipe ? Pause<PipeInput<ContinuationPipe>> : never)
export type RawNodeOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> = NodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
export type SettledNodeOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> =
	| Success<PipeOutput<OutputPipe>>
	| (ErrorPipe extends ContractPipe ? DomainError<PipeOutput<ErrorPipe>> : never)
	| ExecutionFailure
	| (ContinuationPipe extends ContractPipe ? Pause<PipeOutput<ContinuationPipe>> : never)
export type TerminalNodeOutcome<OutputPipe extends ContractPipe, ErrorPipe extends ContractPipe | undefined> = Extract<
	SettledNodeOutcome<OutputPipe, ErrorPipe, undefined>,
	{ status: 'success' | 'error' | 'failure' }
>
export type PreparedNodeInput<InputPipe extends ContractPipe | undefined> = InputPipe extends ContractPipe
	? { status: 'success'; input: PipeOutput<InputPipe> } | { status: 'failure'; error: FailureDetails }
	: { status: 'success' }

export interface PreparationContext {
	getInput(): unknown
}

export interface SettlementContext {
	getOutput(): unknown
}

export interface ExecutionContext<Input, ContinuationPipe extends ContractPipe | undefined = undefined> {
	getInput(): Input
	getTurn(): ContinuationPipe extends ContractPipe
		? { type: 'start' } | { type: 'resume'; continuation: PipeOutput<ContinuationPipe> }
		: { type: 'start' }
	getChildOutcome(key: string): Promise<Result<ChildOutcome, ChildOutcomeError>>
}

export type ValidatedPipe<PipeType extends ContractPipe> =
	JSONCompatible<PipeInput<PipeType>> extends true
		? JSONCompatible<PipeOutput<PipeType>> extends true
			? PipeType
			: never
		: never

export type NodeDefinition<
	OutputPipe extends ContractPipe,
	InputPipe extends ContractPipe | undefined,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> = {
	output: ValidatedPipe<OutputPipe>
	run(
		context: ExecutionContext<InputPipe extends ContractPipe ? PipeOutput<InputPipe> : undefined, ContinuationPipe>,
	):
		| RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		| Promise<RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>>
} & (InputPipe extends ContractPipe ? { input: ValidatedPipe<InputPipe> } : { input?: never }) &
	(ErrorPipe extends ContractPipe ? { error: ValidatedPipe<ErrorPipe> } : { error?: never }) &
	(ContinuationPipe extends ContractPipe
		? { continuation: ValidatedPipe<ContinuationPipe> }
		: { continuation?: never })
