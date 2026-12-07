import type { PreparedNodeAST } from '../ast'
import type { Node, StageAddressTypes, ChildRequest, CallChildrenOutcome, Failure } from '../node'

export type ProcessedCallChildrenOutcome<Continuation = unknown> = Omit<
	CallChildrenOutcome<Continuation>,
	'children' | 'continuation'
> & {
	children: readonly (ChildRequest & { run: readonly string[] })[]
} & (undefined extends Continuation ? { continuation?: Continuation } : { continuation: Continuation })

export type Checkpoint<T> = { readonly at: string; readonly outcome: T }
type PreparationFailure =
	| { status: 'failure'; error: { code: 'binding'; message: 'Binding evaluation failed' } }
	| { status: 'failure'; error: { code: 'validation'; boundary: 'input'; message: 'Node validation failed' } }
	| { status: 'failure'; error: { code: 'execution'; message: 'Node preparation failed' } }
type PreparationSuccess<Input> = undefined extends Input
	? { status: 'success'; value?: Input }
	: { status: 'success'; value: Input }
export type PreparationOutcome<Input = unknown> = PreparationSuccess<Input> | PreparationFailure
export type RawOutcome = { [field: string]: unknown } & {
	status: 'success' | 'error' | 'failure' | 'wait' | 'callChildren'
}
type WaitOutcome<Continuation> = { status: 'wait'; duration: number } & (undefined extends Continuation
	? { continuation?: Continuation }
	: { continuation: Continuation })
export type ProcessedOutcome =
	| { status: 'success'; value?: unknown }
	| { status: 'error'; error?: unknown }
	| WaitOutcome<unknown>
	| ProcessedCallChildrenOutcome
	| Failure

type InterruptionFailure = {
	status: 'failure'
	error: { code: 'interruption'; message: 'Invocation interrupted' }
}
type StartCheckpoints<Input, Raw, Processed> =
	| { prepared?: never; returned?: never; processed?: never }
	| {
			prepared: Checkpoint<Extract<PreparationOutcome<Input>, { status: 'success' }>>
			returned?: never
			processed?: never
	  }
	| {
			prepared: Checkpoint<Extract<PreparationOutcome<Input>, { status: 'success' }>>
			returned: Checkpoint<Raw>
			processed?: Checkpoint<Processed>
	  }
	| {
			prepared: Checkpoint<PreparationFailure>
			returned?: never
			processed?: Checkpoint<PreparationFailure>
	  }
	| {
			prepared?: Checkpoint<Extract<PreparationOutcome<Input>, { status: 'success' }>>
			returned?: never
			processed: Checkpoint<InterruptionFailure>
	  }
type ResumeCheckpoints<Raw, Processed> = { prepared?: never } & (
	| { returned?: never; processed?: never }
	| { returned: Checkpoint<Raw>; processed?: Checkpoint<Processed> }
	| { returned?: never; processed: Checkpoint<InterruptionFailure> }
)
type StartTurn = { readonly type: 'start'; readonly from?: never }
type ResumeTurn = { readonly type: 'resume'; readonly from: string }
type AdvanceStage =
	| {
			readonly type: 'step'
			readonly stepId: string
			readonly previous: string
			readonly node?: never
			readonly input?: never
	  }
	| {
			readonly type: 'nested'
			readonly previous: string
			readonly stepId?: never
			readonly node?: never
			readonly input?: never
	  }
	| {
			readonly type: 'final'
			readonly previous: string
			readonly stepId?: never
			readonly node?: never
			readonly input?: never
	  }
type InitialStartStage<Input = unknown> = {
	readonly type: 'initial'
	readonly node: PreparedNodeAST
	readonly previous?: never
	readonly stepId?: never
} & ([Input] extends [undefined]
	? { readonly input?: never }
	: undefined extends Input
		? { readonly input?: Input }
		: { readonly input: Input })
type ResumeStage =
	| {
			readonly type: 'initial'
			readonly node?: never
			readonly input?: never
			readonly previous?: never
			readonly stepId?: never
	  }
	| Exclude<AdvanceStage, { type: 'final' }>

export type InvocationInstruction = {
	readonly run: readonly string[]
} & (
	| {
			readonly execution: { readonly type: 'admit'; readonly node: PreparedNodeAST }
			readonly scope: readonly []
			readonly stage: {
				readonly type: 'initial'
				readonly input?: unknown
				readonly node?: never
				readonly previous?: never
				readonly stepId?: never
			}
			readonly turn: StartTurn
	  }
	| ({
			readonly execution: { readonly type: 'advance'; readonly node?: never }
			readonly scope: readonly string[]
	  } & (
			| { readonly stage: AdvanceStage; readonly turn: StartTurn }
			| { readonly stage: ResumeStage; readonly turn: ResumeTurn }
	  ))
)

type Completed<C> = C extends unknown
	? {
			[K in keyof C]: NonNullable<C[K]> extends never
				? never
				: NonNullable<C[K]> extends Checkpoint<infer Outcome>
					? Outcome
					: C[K]
		}
	: never

export type InvocationEvidence = { scope: string[] } & (
	| ({ stage: InitialStartStage | AdvanceStage; turn: StartTurn } & Completed<
			StartCheckpoints<unknown, RawOutcome, ProcessedOutcome>
	  >)
	| ({ stage: ResumeStage; turn: ResumeTurn } & Completed<ResumeCheckpoints<RawOutcome, ProcessedOutcome>>)
)

type SelectedPayloads<N> =
	N extends Node<infer _I, infer _O, infer _E, infer _C, infer S>
		? {
				input: S['preparation']
				raw: S['outcome']
				processed:
					| Extract<S['outcome'], { status: 'success' | 'error' | 'failure' | 'wait' }>
					| (Extract<S['outcome'], { status: 'callChildren' }> extends infer Call
							? Call extends { continuation: infer Continuation }
								? ProcessedCallChildrenOutcome<Continuation>
								: never
							: never)
			}
		: {
				input: unknown
				raw: RawOutcome
				processed: ProcessedOutcome
			}

export type InvocationRecord<N = undefined> = {
	readonly id: string
	readonly run: readonly string[]
} & (
	| (RecordAddress<N, 'start'> & { readonly turn: StartTurn } & StartCheckpoints<
				SelectedPayloads<N>['input'],
				SelectedPayloads<N>['raw'],
				SelectedPayloads<N>['processed']
			>)
	| (RecordAddress<N, 'resume'> & { readonly turn: ResumeTurn } & ResumeCheckpoints<
				SelectedPayloads<N>['raw'],
				SelectedPayloads<N>['processed']
			>)
)

type RecordAddress<N, Turn extends 'start' | 'resume'> =
	N extends Node<infer I, infer _O, infer _E, infer _C, infer S>
		? | (Turn extends 'start'
					? { readonly scope: readonly []; readonly stage: InitialStartStage<I> }
					: [S['address']['continuation']] extends [never]
						? never
						: { readonly scope: readonly []; readonly stage: Extract<ResumeStage, { type: 'initial' }> })
			| SelectAddress<ScopeAddress<S['address'], readonly []>, Turn>
		: Turn extends 'start'
			? | { readonly scope: readonly []; readonly stage: InitialStartStage }
				| {
						readonly scope: readonly string[]
						readonly stage: AdvanceStage
				  }
			: | { readonly scope: readonly []; readonly stage: Extract<ResumeStage, { type: 'initial' }> }
				| {
						readonly scope: readonly string[]
						readonly stage: Exclude<ResumeStage, { type: 'initial' }>
				  }

type SelectAddress<Address, Turn extends 'start' | 'resume'> = Address extends {
	scope: infer Scope
	stage: infer Stage
	continuation: infer Continuation
}
	? Turn extends 'resume'
		? [Continuation] extends [never]
			? never
			: { readonly scope: Scope; readonly stage: Stage }
		: { readonly scope: Scope; readonly stage: Stage }
	: never

type ScopeAddress<A extends StageAddressTypes, Scope extends readonly string[]> = StageAddressTypes extends A
	? | {
				scope: readonly [...Scope, ...string[]]
				stage: Exclude<AdvanceStage, { type: 'final' }>
				continuation: A['continuation']
		  }
		| {
				scope: readonly [...Scope, ...string[]]
				stage: Extract<AdvanceStage, { type: 'final' }>
				continuation: never
		  }
	: | (true extends A['finalizer']
				? { scope: Scope; stage: Extract<AdvanceStage, { type: 'final' }>; continuation: never }
				: never)
		| StepAddress<A['steps'], Scope>

type StepAddress<Step, Scope extends readonly string[]> = Step extends {
	id: infer Id extends string
	node: infer Child extends StageAddressTypes
}
	? Child extends unknown
		? | (false extends Child['finalizer']
					? {
							scope: Scope
							stage: Extract<AdvanceStage, { type: 'step' }> & { readonly stepId: Id }
							continuation: Child['continuation']
						}
					: never)
			| (true extends Child['finalizer']
					? | {
								scope: readonly [...Scope, Id]
								stage: Extract<AdvanceStage, { type: 'nested' }>
								continuation: Child['continuation']
						  }
						| ScopeAddress<Child, readonly [...Scope, Id]>
					: never)
		: never
	: never
