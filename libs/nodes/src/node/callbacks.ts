import type { PreparedNodeAST } from '../ast'
import type { NodeContract } from '../contracts'
import type { JSONValue } from '../json'

export type Failure = {
	status: 'failure'
	error: {
		code: 'execution' | 'validation' | 'interruption' | 'binding'
		message: string
		boundary?: 'input' | 'output' | 'continuation' | 'error'
	}
}

export type ChildResult =
	| { status: 'none' }
	| { status: 'pending' }
	| { status: 'success'; value?: JSONValue }
	| { status: 'error'; error?: JSONValue }
	| Failure

export type RunContext = {
	readonly getChildResult: (id: string) => Promise<ChildResult>
	readonly limits: {
		readonly maxChildrenPerCall: 10
		readonly maxPayloadBytes: 1_048_576
	}
}

export type ChildRequest = { id: string; node: PreparedNodeAST; input?: JSONValue }
export type CallChildrenOutcome<Continuation = unknown> = {
	status: 'callChildren'
	children: readonly ChildRequest[]
	continuation: Continuation
}
type InvocationInput<Input extends JSONValue | undefined> = [Input] extends [undefined]
	? Record<never, never>
	: { input: Input }
type DefinitionInput<Input extends JSONValue | undefined> = [Input] extends [undefined]
	? [Input] extends [never]
		? { input: never }
		: { input?: never }
	: { input: NodeContract<Exclude<Input, undefined>> }
export type StartInvocation<Input extends JSONValue | undefined> = { type: 'start' } & InvocationInput<Input>
export type ResumeInvocation<Input extends JSONValue | undefined, Continuation extends JSONValue> = {
	type: 'resume'
	continuation: Continuation
} & InvocationInput<Input>

export type Invocation<Input extends JSONValue | undefined, Continuation extends JSONValue = never> = [
	Continuation,
] extends [never]
	? StartInvocation<Input>
	: StartInvocation<Input> | ResumeInvocation<Input, Continuation>

export type NodeOutcome<
	Output extends JSONValue,
	Error extends JSONValue = never,
	Continuation extends JSONValue = never,
> =
	| { status: 'success'; value: Output }
	| Failure
	| ([Error] extends [never] ? never : { status: 'error'; error: Error })
	| ([Continuation] extends [never]
			? never
			: { status: 'wait'; duration: number; continuation: Continuation } | CallChildrenOutcome<Continuation>)

export type NodeRun<
	Input extends JSONValue | undefined,
	Output extends JSONValue,
	Error extends JSONValue = never,
	Continuation extends JSONValue = never,
> = (
	context: RunContext,
	invocation: Invocation<NoInfer<Input>, NoInfer<Continuation>>,
) =>
	| NodeOutcome<NoInfer<Output>, NoInfer<Error>, NoInfer<Continuation>>
	| PromiseLike<NodeOutcome<NoInfer<Output>, NoInfer<Error>, NoInfer<Continuation>>>

export type NodeDefinition<
	Input extends JSONValue | undefined,
	Output extends JSONValue,
	Error extends JSONValue = never,
	Continuation extends JSONValue = never,
> = {
	[key: string]: unknown
	output: NodeContract<Output>
	run: NodeRun<Input, Output, Error, Continuation>
} & DefinitionInput<Input> &
	([Error] extends [never] ? { error?: never } : { error: NodeContract<Error> }) &
	([Continuation] extends [never] ? { continuation?: never } : { continuation: NodeContract<Continuation> })
