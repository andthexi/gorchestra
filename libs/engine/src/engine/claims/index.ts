import { randomUUID } from 'node:crypto'

import { ClaimAuthorityError } from '../../claim-authority/index.js'
import type { Result } from '../../result.js'
import type { Store, Call, Round, EngineError, ChildOutcomeError } from '../../types/index.js'
import type { AcquisitionResult, ClaimContext, ClaimFailure } from '../types.js'

type ClaimTransactionResult<Value> = Result<Value, ClaimFailure>

class ClaimScope {
	readonly #store: Store
	readonly #callId: string
	readonly #roundOrder: number
	readonly #token: string
	readonly #timeoutMs: number
	#tail: Promise<void> = Promise.resolve()
	#closed = false
	#failure: ClaimFailure | undefined
	#heartbeatPending: Promise<ClaimTransactionResult<void>> | undefined
	#timer: ReturnType<typeof setInterval>

	constructor(
		store: Store,
		callId: string,
		roundOrder: number,
		token: string,
		intervalMs: number,
		timeoutMs: number,
	) {
		this.#store = store
		this.#callId = callId
		this.#roundOrder = roundOrder
		this.#token = token
		this.#timeoutMs = timeoutMs
		this.#timer = setInterval(() => void this.heartbeat(), intervalMs)
	}

	transaction<Value>(
		operation: () => Promise<Value>,
		closeAfterCommit: boolean | ((value: Value) => boolean) = false,
	): Promise<Result<Value, Extract<ChildOutcomeError, { type: 'storage' | 'claim-lost' }>>> {
		const pending = this.#tail.then(async (): Promise<ClaimTransactionResult<Value>> => {
			if (this.#closed) return { ok: false, error: this.#failure ?? { type: 'claim-lost' } }
			if (this.#failure) return { ok: false, error: this.#failure }
			try {
				const value = await this.#store.tx(operation)
				if (typeof closeAfterCommit === 'function' ? closeAfterCommit(value) : closeAfterCommit)
					this.#closeSlot()
				return { ok: true, value }
			} catch (error) {
				this.#failure = error instanceof ClaimAuthorityError ? { type: 'claim-lost' } : { type: 'storage' }
				this.#closeSlot()
				return { ok: false, error: this.#failure }
			}
		})
		this.#tail = pending.then(
			() => undefined,
			() => undefined,
		)
		return pending
	}

	heartbeat = (): Promise<Result<void, Extract<ChildOutcomeError, { type: 'storage' | 'claim-lost' }>>> => {
		if (this.#heartbeatPending) return this.#heartbeatPending
		const pending = this.transaction(() =>
			this.#store.saveRoundHeartbeat(this.#callId, this.#roundOrder, this.#token, this.#timeoutMs),
		).finally(() => {
			if (this.#heartbeatPending === pending) this.#heartbeatPending = undefined
		})
		this.#heartbeatPending = pending
		return pending
	}

	#closeSlot(): void {
		if (this.#closed) return
		this.#closed = true
		clearInterval(this.#timer)
	}

	close = async (): Promise<Extract<ChildOutcomeError, { type: 'storage' | 'claim-lost' }> | undefined> => {
		this.#closeSlot()
		await this.#tail
		return this.#failure
	}
}

export async function acquireOldest(
	store: Store,
	heartbeat: { intervalMs: number; timeoutMs: number },
): Promise<AcquisitionResult> {
	for (;;) {
		let candidate: { callId: string; order: number } | null
		try {
			candidate = await store.getQueuedRound()
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}
		if (candidate === null) return { ok: true, value: { status: 'empty' } }
		const token = randomUUID()
		let claimed: { call: Call } | null
		try {
			claimed = await store.tx(async () => {
				const snapshot = await store.getCallWithRounds(candidate.callId)
				if (!snapshot || snapshot.call.settled) return null
				let latest: Round | undefined
				for (const round of snapshot.rounds) {
					if (round.callId === candidate.callId && (!latest || round.order > latest.order)) latest = round
				}
				if (!latest || latest.order !== candidate.order || latest.claimed || latest.settled) return null
				const acquired = await store.saveRoundClaimed(
					candidate.callId,
					candidate.order,
					token,
					heartbeat.timeoutMs,
				)
				return acquired ? { call: snapshot.call } : null
			})
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}
		if (claimed === null) continue
		const scope = new ClaimScope(
			store,
			candidate.callId,
			candidate.order,
			token,
			heartbeat.intervalMs,
			heartbeat.timeoutMs,
		)
		return {
			ok: true,
			value: { status: 'acquired', call: claimed.call, roundOrder: candidate.order, token, scope },
		}
	}
}

export async function enterClaimedWork<Value>(
	store: Store,
	heartbeat: { intervalMs: number; timeoutMs: number },
	operation: (context: ClaimContext) => Promise<Value>,
	onClose?: (failure: ClaimFailure | undefined) => void,
): Promise<Result<{ status: 'empty' } | { status: 'entered'; value: Value }, EngineError>> {
	const acquired = await acquireOldest(store, heartbeat)
	if (!acquired.ok) return acquired
	if (acquired.value.status === 'empty') return { ok: true, value: { status: 'empty' } }
	try {
		const value = await operation(acquired.value)
		return { ok: true, value: { status: 'entered', value } }
	} finally {
		const failure = await acquired.value.scope.close()
		onClose?.(failure)
	}
}
