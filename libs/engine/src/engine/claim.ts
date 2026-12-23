import type { Result } from '@gorchestra/core'
import type { ChildOutcomeError } from '@gorchestra/nodes'

import type { Store } from '../store/index.js'
import { StoreRefusalError } from '../store/index.js'

type ClaimFailure = { type: 'storage' } | { type: 'claim-lost' }
type ClaimTransactionResult<Value> = { ok: true; value: Value } | { ok: false; error: ClaimFailure }

export class ClaimScope {
	private tail: Promise<void> = Promise.resolve()
	private closed = false
	private failure: ClaimFailure | undefined
	private heartbeatPending: Promise<ClaimTransactionResult<void>> | undefined
	private readonly timer: ReturnType<typeof setInterval>

	constructor(
		private readonly store: Store,
		private readonly callId: string,
		private readonly roundOrder: number,
		private readonly token: string,
		private readonly intervalMs: number,
		private readonly timeoutMs: number,
	) {
		this.timer = setInterval(() => {
			void this.heartbeat()
		}, intervalMs)
	}

	transaction<Value>(
		operation: () => Promise<Value>,
		closeAfterCommit: boolean | ((value: Value) => boolean) = false,
	): Promise<Result<Value, Extract<ChildOutcomeError, { type: 'storage' | 'claim-lost' }>>> {
		const pending = this.tail.then(async (): Promise<ClaimTransactionResult<Value>> => {
			if (this.closed) return { ok: false, error: this.failure ?? { type: 'claim-lost' } }
			if (this.failure) return { ok: false, error: this.failure }
			try {
				const value = await this.store.tx(operation)
				if (typeof closeAfterCommit === 'function' ? closeAfterCommit(value) : closeAfterCommit)
					this.closeSlot()
				return { ok: true, value }
			} catch (error) {
				this.failure = StoreRefusalError.is(error) ? { type: 'claim-lost' } : { type: 'storage' }
				this.closeSlot()
				return { ok: false, error: this.failure }
			}
		})
		this.tail = pending.then(
			() => undefined,
			() => undefined,
		)
		return pending
	}

	heartbeat = (): Promise<Result<void, Extract<ChildOutcomeError, { type: 'storage' | 'claim-lost' }>>> => {
		if (this.heartbeatPending) return this.heartbeatPending
		const pending = this.transaction(() =>
			this.store.saveRoundHeartbeat(this.callId, this.roundOrder, this.token, this.timeoutMs),
		).finally(() => {
			if (this.heartbeatPending === pending) this.heartbeatPending = undefined
		})
		this.heartbeatPending = pending
		return pending
	}

	close = async (): Promise<Extract<ChildOutcomeError, { type: 'storage' | 'claim-lost' }> | undefined> => {
		this.closeSlot()
		await this.tail
		return this.failure
	}

	private closeSlot(): void {
		if (this.closed) return
		this.closed = true
		clearInterval(this.timer)
	}
}
