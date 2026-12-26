import type { Schema, SchemaValue, ValidationPathError } from '@gorchestra/schema-language'

import type { ChildRequest, NodeReference, PinnedNodeReference } from '../protocol/index.js'
import type { ResolutionError } from '../resolver/index.js'

export type { ChildRequest, ValidationPathError }
export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }
export type NodeValidationFailure = {
	code: 'validation'
	boundary: 'input' | 'output' | 'error' | 'continuation'
	errors: readonly ValidationPathError[]
}
export type FailureDetails =
	| NodeValidationFailure
	| { code: 'execution'; phase: 'prepare' | 'execute' | 'settle' }
	| { code: 'child-duplicate'; keys: string[] }
	| {
			code: 'child-resolution'
			failures: { key: string; node: NodeReference | PinnedNodeReference; cause: ResolutionError }[]
	  }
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
export type NodeOutcome<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> =
	| (Output extends Schema
			? { status: 'success'; value: SchemaValue<Output> }
			: { status: 'success'; value?: undefined })
	| (Error extends Schema ? { status: 'error'; error: SchemaValue<Error> } : { status: 'error'; error?: undefined })
	| ExecutionFailure
	| (Continuation extends Schema
			? Pause<SchemaValue<Continuation>>
			: Omit<Pause<undefined>, 'continuation'> & { continuation?: undefined })
export type RawNodeOutcome<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = NodeOutcome<Output, Error, Continuation> | { status: 'error'; error: unknown }
export type SettledNodeOutcome<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = NodeOutcome<Output, Error, Continuation>
export type TerminalNodeOutcome<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
> = Extract<SettledNodeOutcome<Output, Error, undefined>, { status: 'success' | 'error' | 'failure' }>
export type ChildOutcome = { status: 'pending' } | TerminalNodeOutcome
export type ChildOutcomeError =
	| { type: 'storage' }
	| { type: 'claim-lost' }
	| { type: 'not-found'; target: { type: 'child'; parent: string; key: string } }
export type ReceivingError = {
	type: 'validation'
	boundary: 'output' | 'error'
	errors: readonly ValidationPathError[]
}
export interface OutcomeContract<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
> {
	readonly output: Output
	readonly error: Error
}
export interface HostExecutionContext<Input = unknown, Continuation extends Schema | undefined = Schema | undefined> {
	getInput(): Input
	getTurn(): Continuation extends Schema
		? { type: 'start' } | { type: 'resume'; continuation: SchemaValue<Continuation> }
		: { type: 'start' } | { type: 'resume'; continuation?: undefined }
	getChildOutcome(key: string): Promise<Result<ChildOutcome, ChildOutcomeError>>
}
export interface ExecutionContext<
	Input = unknown,
	Continuation extends Schema | undefined = Schema | undefined,
> extends Omit<HostExecutionContext<Input, Continuation>, 'getChildOutcome'> {
	getChildOutcome<Output extends Schema | undefined, Error extends Schema | undefined>(
		contract: OutcomeContract<Output, Error>,
		key: string,
	): Promise<Result<{ status: 'pending' } | TerminalNodeOutcome<Output, Error>, ChildOutcomeError | ReceivingError>>
}
export type PreparedNodeInput<Input extends Schema | undefined = Schema | undefined> =
	| (Input extends Schema
			? { status: 'success'; input: SchemaValue<Input> }
			: { status: 'success'; input?: undefined })
	| ExecutionFailure
export type NodeDefinition<
	Output extends Schema | undefined,
	Input extends Schema | undefined,
	Error extends Schema | undefined,
	Continuation extends Schema | undefined,
> = {
	run(
		this: void,
		context: ExecutionContext<
			Input extends Schema ? SchemaValue<NoInfer<Input>> : undefined,
			NoInfer<Continuation>
		>,
	): NoInfer<NodeOutcome<Output, Error, Continuation>> | Promise<NoInfer<NodeOutcome<Output, Error, Continuation>>>
} & ([Output] extends [Schema] ? { output: Output } : { output?: Output }) &
	([Input] extends [Schema] ? { input: Input } : { input?: Input }) &
	([Error] extends [Schema] ? { error: Error } : { error?: Error }) &
	([Continuation] extends [Schema] ? { continuation: Continuation } : { continuation?: Continuation })
