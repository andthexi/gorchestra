import type {
	ChildOutcomeError,
	ChildRequest,
	FailureDetails,
	JSONValue,
	NodeReference,
	PinnedNodeReference,
	ResolutionError,
} from '@gorchestra/nodes'

export type CallTree = { id: string; from: number; key: string }[]
export type CreateCallData = { node: PinnedNodeReference; input?: JSONValue; tree: CallTree }

export type RawStoreOutcome =
	| { status: 'success'; value: JSONValue | undefined }
	| { status: 'error'; error: JSONValue | undefined }
	| { status: 'failure'; error: FailureDetails }
	| {
			status: 'pause'
			continuation: JSONValue | undefined
			pause:
				| { type: 'wait' }
				| { type: 'schedule'; duration: number }
				| { type: 'call'; children: Record<string, ChildRequest> }
	  }

export type SettledStoreOutcome = RawStoreOutcome
export type TerminalStoreOutcome = Extract<SettledStoreOutcome, { status: 'success' | 'error' | 'failure' }>

export type Call = {
	id: string
	tree: CallTree
	admitted: { at: Date; node: PinnedNodeReference; input?: JSONValue }
} & (
	| {
			prepared?: never
			settled?: { at: Date; outcome: Extract<TerminalStoreOutcome, { status: 'failure' }> }
	  }
	| {
			prepared: { at: Date; input?: JSONValue }
			settled?: { at: Date; outcome: TerminalStoreOutcome }
	  }
)

export type Round = {
	callId: string
	order: number
	queued: { at: Date }
} & (
	| { claimed?: never; executed?: never; settled?: never }
	| {
			claimed: { at: Date; token: string; heartbeat: { at: Date; expires: Date } }
			executed?: never
			settled?: { at: Date; outcome: SettledStoreOutcome }
	  }
	| {
			claimed: { at: Date; token: string; heartbeat: { at: Date; expires: Date } }
			executed: { at: Date; outcome: RawStoreOutcome }
			settled?: { at: Date; outcome: SettledStoreOutcome }
	  }
)

export type CallWithRounds = { call: Call; rounds: Round[] }
export type EngineError =
	| ChildOutcomeError
	| { type: 'not-found'; target: { type: 'round'; callId: string; roundOrder: number } }
	| { type: 'resolution'; node: NodeReference; cause: ResolutionError }

export type { ChildOutcomeError }

export class StoreRefusalError extends Error {
	#refusal = true

	constructor(reason: string) {
		super(`Store refused protected write: ${reason}`)
		this.name = 'StoreRefusalError'
	}

	static is(error: unknown): error is StoreRefusalError {
		return typeof error === 'object' && error !== null && #refusal in error
	}
}

export interface Store {
	tx<T>(callback: () => Promise<T>): Promise<T>
	createCall(data: CreateCallData): Promise<string>
	createRound(callId: string, order: number): Promise<void>
	saveRoundClaimed(callId: string, roundOrder: number, token: string, timeoutMs: number): Promise<boolean>
	saveRoundHeartbeat(callId: string, roundOrder: number, token: string, timeoutMs: number): Promise<void>
	saveCallPrepared(
		callId: string,
		roundOrder: number,
		token: string,
		preparedInput: { input?: JSONValue },
	): Promise<void>
	saveRoundExecuted(callId: string, roundOrder: number, token: string, rawOutcome: RawStoreOutcome): Promise<void>
	saveRoundSettled(
		callId: string,
		roundOrder: number,
		token: string,
		settledOutcome: SettledStoreOutcome,
	): Promise<void>
	saveCallSettled(
		callId: string,
		roundOrder: number,
		token: string,
		terminalOutcome: TerminalStoreOutcome,
	): Promise<void>
	scheduleWakeup(callId: string, roundOrder: number): Promise<void>
	getCall(id: string): Promise<Call | null>
	getCallWithRounds(id: string): Promise<CallWithRounds | null>
	getQueuedRound(): Promise<{ callId: string; order: number } | null>
	getClaimedRounds(): Promise<{ callId: string; order: number }[]>
	getChildCall(parentCallId: string, key: string): Promise<Call | null>
	getChildCalls(parentCallId: string): Promise<Call[]>
	isDue(deadline: Date): Promise<boolean>
}
