import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import { ClaimAuthorityError } from '../../claim-authority/index.js'
import type {
	Call,
	CallWithRounds,
	CreateCallData,
	RawStoreOutcome,
	SettledStoreOutcome,
	TerminalStoreOutcome,
	Round,
	Store,
} from '../../types/index.js'

type PreparedInput = Parameters<Store['saveCallPrepared']>[3]
type ClaimedRound = Round & { claimed: { at: Date; token: string; heartbeat: { at: Date; expires: Date } } }

type Transaction = {
	active: boolean
	calls: Map<string, Call>
	rounds: Map<string, Round>
	settledRoundKeys: Set<string>
	terminalRoundKeys: Set<string>
	terminalCallKeys: Set<string>
	wakeupIntents: Map<string, { callId: string; roundOrder: number }>
	finalGuards: (() => void)[]
}

class TransactionGuard {
	#tail: Promise<void> = Promise.resolve()

	acquire = async (): Promise<() => void> => {
		const previous = this.#tail
		let unlock!: () => void
		this.#tail = new Promise<void>((resolve) => {
			unlock = resolve
		})
		await previous
		let released = false
		return () => {
			if (released) throw new Error('Transaction guard released more than once')
			released = true
			unlock()
		}
	}
}

export class InMemoryStore implements Store {
	#context = new AsyncLocalStorage<Transaction>()
	#guard = new TransactionGuard()
	#calls = new Map<string, Call>()
	#rounds = new Map<string, Round>()
	#wakeupIntents = new Map<string, { callId: string; roundOrder: number }>()

	tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		if (this.#currentTransaction()) throw new Error('Nested Store transactions are not supported')
		const release = await this.#guard.acquire()
		const transaction: Transaction = {
			active: true,
			calls: new Map(),
			rounds: new Map(),
			settledRoundKeys: new Set(),
			terminalRoundKeys: new Set(),
			terminalCallKeys: new Set(),
			wakeupIntents: new Map(),
			finalGuards: [],
		}
		try {
			const value = await this.#context.run(transaction, callback)
			for (const validate of transaction.finalGuards) validate()
			transaction.active = false
			for (const [id, call] of transaction.calls) this.#calls.set(id, call)
			for (const [key, round] of transaction.rounds) this.#rounds.set(key, round)
			for (const [key, intent] of transaction.wakeupIntents) this.#wakeupIntents.set(key, intent)
			return value
		} catch (error) {
			transaction.active = false
			throw error
		} finally {
			release()
		}
	}

	createCall = (data: CreateCallData): Promise<string> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const id = randomUUID()
			if (this.#visibleCall(id, transaction)) throw new Error('Generated duplicate Call ID')
			const admittedAt = this.#now()
			const call: Call = {
				id,
				tree: data.tree,
				admitted:
					data.input === undefined
						? { at: admittedAt, node: data.node }
						: { at: admittedAt, node: data.node, input: data.input },
			}
			const round: Round = { callId: id, order: 0, queued: { at: admittedAt } }
			transaction.calls.set(id, call)
			transaction.rounds.set(roundKey(id, 0), round)
			return id
		})
	}

	createRound = (callId: string, order: number): Promise<void> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			if (!this.#visibleCall(callId, transaction)) throw new Error('Call not found')
			const history = this.#visibleRounds(transaction).filter((round) => round.callId === callId)
			let latestOrder = -1
			for (const round of history) latestOrder = Math.max(latestOrder, round.order)
			if (order !== latestOrder + 1) throw new Error('Round order must append to the latest history')
			const key = roundKey(callId, order)
			if (this.#visibleRound(key, transaction)) throw new Error('Round already exists')
			transaction.rounds.set(key, { callId, order, queued: { at: this.#now() } })
		})
	}

	saveRoundClaimed = (callId: string, roundOrder: number, token: string, timeoutMs: number): Promise<boolean> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const call = this.#visibleCall(callId, transaction)
			if (!call || call.settled) return false

			let latestOrder = -1
			for (const round of this.#visibleRounds(transaction)) {
				if (round.callId === callId) latestOrder = Math.max(latestOrder, round.order)
			}

			const key = roundKey(callId, roundOrder)
			const round = this.#visibleRound(key, transaction)
			if (
				!round ||
				round.callId !== callId ||
				round.order !== roundOrder ||
				roundOrder !== latestOrder ||
				round.claimed ||
				round.settled
			)
				return false

			const claimedAt = this.#now()
			transaction.rounds.set(key, {
				...round,
				claimed: {
					at: claimedAt,
					token,
					heartbeat: {
						at: claimedAt,
						expires: new Date(claimedAt.getTime() + timeoutMs),
					},
				},
			})
			return true
		})
	}

	saveRoundHeartbeat = (callId: string, roundOrder: number, token: string, timeoutMs: number): Promise<void> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const { key, round } = this.#requireLiveClaim(callId, roundOrder, token, transaction)
			const at = this.#now()
			transaction.rounds.set(key, {
				...round,
				claimed: {
					...round.claimed,
					heartbeat: { at, expires: new Date(at.getTime() + timeoutMs) },
				},
			})
			this.#addFinalGuard(transaction, round, key)
		})
	}

	saveCallPrepared = (
		callId: string,
		roundOrder: number,
		token: string,
		preparedInput: PreparedInput,
	): Promise<void> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const { key, call, round } = this.#requireLiveClaim(callId, roundOrder, token, transaction)
			if (
				call.prepared !== undefined ||
				('executed' in round && round.executed !== undefined) ||
				('settled' in round && round.settled !== undefined)
			)
				throw new ClaimAuthorityError('preparation is not valid after preparation, execution or settlement')
			const at = this.#now()
			transaction.calls.set(callId, {
				...call,
				prepared: preparedInput.input === undefined ? { at } : { at, input: preparedInput.input },
			})
			this.#addFinalGuard(transaction, round, key)
		})
	}

	saveRoundExecuted = (
		callId: string,
		roundOrder: number,
		token: string,
		rawOutcome: RawStoreOutcome,
	): Promise<void> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const { key, call, round } = this.#requireLiveClaim(callId, roundOrder, token, transaction)
			if (call.prepared === undefined) throw new ClaimAuthorityError('execution requires a prepared Call')
			if (
				('settled' in round && round.settled !== undefined) ||
				('executed' in round && round.executed !== undefined)
			)
				throw new ClaimAuthorityError('execution is not valid after execution or settlement')
			transaction.rounds.set(key, { ...round, executed: { at: this.#now(), outcome: rawOutcome } })
			this.#addFinalGuard(transaction, round, key)
		})
	}

	saveRoundSettled = (
		callId: string,
		roundOrder: number,
		token: string,
		settledOutcome: SettledStoreOutcome,
	): Promise<void> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const key = roundKey(callId, roundOrder)
			const callAtEntry = this.#visibleCall(callId, transaction)
			const roundAtEntry = this.#visibleRound(key, transaction)
			if (
				!callAtEntry ||
				!roundAtEntry ||
				callAtEntry.settled ||
				roundAtEntry.callId !== callId ||
				roundAtEntry.order !== roundOrder ||
				this.#latestOrder(callId, transaction) !== roundOrder ||
				!roundAtEntry.claimed ||
				roundAtEntry.claimed.token !== token ||
				roundAtEntry.settled ||
				roundAtEntry.claimed.heartbeat.expires.getTime() <= this.#now().getTime()
			)
				throw new ClaimAuthorityError('Round settlement requires the live latest claimed Round')
			const { key: validatedKey, call, round } = this.#requireLiveClaim(callId, roundOrder, token, transaction)
			if (key !== validatedKey || round !== roundAtEntry || call !== callAtEntry)
				throw new ClaimAuthorityError('Round settlement target changed during validation')
			if (call.prepared === undefined && settledOutcome.status !== 'failure')
				throw new ClaimAuthorityError('a Call without preparation may only settle framework failure')
			const at = this.#now()
			transaction.rounds.set(key, { ...round, settled: { at, outcome: settledOutcome } })
			transaction.settledRoundKeys.add(key)
			if (settledOutcome.status !== 'pause') transaction.terminalRoundKeys.add(key)
			this.#addFinalGuard(transaction, round, key)
		})
	}

	scheduleWakeup = (callId: string, roundOrder: number): Promise<void> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const key = roundKey(callId, roundOrder)
			const call = this.#visibleCall(callId, transaction)
			const round = this.#visibleRound(key, transaction)
			if (
				!call ||
				call.settled ||
				!round ||
				round.callId !== callId ||
				round.order !== roundOrder ||
				this.#latestOrder(callId, transaction) !== roundOrder ||
				!transaction.settledRoundKeys.has(key) ||
				round.settled?.outcome.status !== 'pause' ||
				round.settled.outcome.pause.type !== 'schedule'
			)
				throw new ClaimAuthorityError('wakeup intent requires its latest scheduled Round settlement')
			transaction.wakeupIntents.set(key, { callId, roundOrder })
		})
	}

	saveCallSettled = (
		callId: string,
		roundOrder: number,
		token: string,
		terminalOutcome: TerminalStoreOutcome,
	): Promise<void> => {
		const transaction = this.#requireTransaction()
		return Promise.resolve().then(() => {
			const key = roundKey(callId, roundOrder)
			const callAtEntry = this.#visibleCall(callId, transaction)
			const roundAtEntry = this.#visibleRound(key, transaction)
			if (
				!roundAtEntry ||
				!callAtEntry ||
				callAtEntry.settled ||
				roundAtEntry.callId !== callId ||
				roundAtEntry.order !== roundOrder ||
				this.#latestOrder(callId, transaction) !== roundOrder ||
				!roundAtEntry.claimed ||
				roundAtEntry.claimed.token !== token ||
				roundAtEntry.claimed.heartbeat.expires.getTime() <= this.#now().getTime()
			)
				throw new ClaimAuthorityError('terminal Call settlement requires a live latest claimed Round')
			if (
				!transaction.terminalRoundKeys.has(key) ||
				!roundAtEntry.settled ||
				roundAtEntry.settled.outcome.status === 'pause' ||
				!isDeepStrictEqual(roundAtEntry.settled.outcome, terminalOutcome)
			)
				throw new ClaimAuthorityError('terminal Call settlement requires its matching Round settlement')
			if (callAtEntry.prepared === undefined) {
				if (terminalOutcome.status !== 'failure')
					throw new ClaimAuthorityError('a Call without preparation may only settle framework failure')
				transaction.calls.set(callId, {
					...callAtEntry,
					settled: { at: this.#now(), outcome: terminalOutcome },
				})
			} else {
				transaction.calls.set(callId, {
					...callAtEntry,
					settled: { at: this.#now(), outcome: terminalOutcome },
				})
			}
			transaction.terminalCallKeys.add(key)
			this.#addFinalGuard(transaction, roundAtEntry, key)
		})
	}

	getWakeupIntents = async (): Promise<{ callId: string; roundOrder: number }[]> =>
		this.#read((transaction) => {
			const visible = new Map(this.#wakeupIntents)
			for (const [key, intent] of transaction?.wakeupIntents ?? []) visible.set(key, intent)
			return [...visible.values()].map(({ callId, roundOrder }) => ({ callId, roundOrder }))
		})

	getCall = async (id: string): Promise<Call | null> =>
		this.#read((transaction) => this.#visibleCall(id, transaction) ?? null)

	getCallWithRounds = async (id: string): Promise<CallWithRounds | null> =>
		this.#read((transaction) => {
			const call = this.#visibleCall(id, transaction)
			if (!call) return null
			return {
				call,
				rounds: this.#visibleRounds(transaction)
					.filter((round) => round.callId === id)
					.sort((left, right) => left.order - right.order),
			}
		})

	getQueuedRound = async (): Promise<{ callId: string; order: number } | null> =>
		this.#read((transaction) => {
			const rounds = this.#visibleRounds(transaction)
			const candidates: Round[] = []
			for (const call of this.#visibleCalls(transaction)) {
				if (call.settled) continue
				let latest: Round | undefined
				for (const round of rounds) {
					if (round.callId === call.id && (!latest || round.order > latest.order)) latest = round
				}
				if (latest && !latest.claimed && !latest.settled) candidates.push(latest)
			}
			candidates.sort((left, right) => left.queued.at.getTime() - right.queued.at.getTime())
			const oldest = candidates[0]
			return oldest ? { callId: oldest.callId, order: oldest.order } : null
		})

	getClaimedRounds = async (): Promise<{ callId: string; order: number }[]> =>
		this.#read((transaction) => {
			const now = this.#now().getTime()
			const rounds = this.#visibleRounds(transaction)
			const expired: { callId: string; order: number }[] = []
			for (const call of this.#visibleCalls(transaction)) {
				if (call.settled) continue
				let latest: Round | undefined
				for (const round of rounds) {
					if (round.callId === call.id && (!latest || round.order > latest.order)) latest = round
				}
				if (latest?.claimed && !latest.settled && latest.claimed.heartbeat.expires.getTime() <= now)
					expired.push({ callId: latest.callId, order: latest.order })
			}
			return expired
		})

	getChildCall = async (parentCallId: string, key: string): Promise<Call | null> =>
		this.#read((transaction) => {
			for (const call of this.#visibleCalls(transaction)) {
				const edge = call.tree[call.tree.length - 1]
				if (edge?.id === parentCallId && edge.key === key) return call
			}
			return null
		})

	getChildCalls = async (parentCallId: string): Promise<Call[]> =>
		this.#read((transaction) => {
			const children: Call[] = []
			for (const call of this.#visibleCalls(transaction)) {
				const edge = call.tree[call.tree.length - 1]
				if (edge?.id === parentCallId) children.push(call)
			}
			return children
		})

	isDue = async (deadline: Date): Promise<boolean> => this.#read(() => deadline.getTime() <= this.#now().getTime())

	#read = async <Value>(operation: (transaction: Transaction | undefined) => Value): Promise<Value> => {
		const transaction = this.#currentTransaction()
		if (transaction) return operation(transaction)
		return this.#guard.acquire().then((release) => {
			try {
				return operation(undefined)
			} finally {
				release()
			}
		})
	}

	#currentTransaction = (): Transaction | undefined => {
		const transaction = this.#context.getStore()
		return transaction?.active ? transaction : undefined
	}

	#requireTransaction = (): Transaction => {
		const transaction = this.#currentTransaction()
		if (!transaction) throw new Error('Store writes require an active transaction')
		return transaction
	}

	#latestOrder = (callId: string, transaction: Transaction): number => {
		let latestOrder = -1
		for (const round of this.#visibleRounds(transaction)) {
			if (round.callId === callId) latestOrder = Math.max(latestOrder, round.order)
		}
		return latestOrder
	}

	#requireLiveClaim = (
		callId: string,
		roundOrder: number,
		token: string,
		transaction: Transaction,
	): { key: string; call: Call; round: ClaimedRound } => {
		const key = roundKey(callId, roundOrder)
		const call = this.#visibleCall(callId, transaction)
		const round = this.#visibleRound(key, transaction)
		if (!call || call.settled || !round || round.callId !== callId || round.order !== roundOrder)
			throw new ClaimAuthorityError('Call or addressed Round is missing or terminal')
		if (this.#latestOrder(callId, transaction) !== roundOrder)
			throw new ClaimAuthorityError('addressed Round is no longer latest')
		if (!round.claimed || round.claimed.token !== token)
			throw new ClaimAuthorityError('claim token does not own the Round')
		if (transaction.settledRoundKeys.has(key) || transaction.terminalCallKeys.has(key))
			throw new ClaimAuthorityError('Round has already been settled in this transaction')
		if (round.settled) throw new ClaimAuthorityError('Round is already settled')
		if (round.claimed.heartbeat.expires.getTime() <= this.#now().getTime())
			throw new ClaimAuthorityError('claim has expired')
		return { key, call, round }
	}

	#addFinalGuard = (
		transaction: Transaction,
		roundAtEntry: ClaimedRound,
		key = roundKey(roundAtEntry.callId, roundAtEntry.order),
	): void => {
		const callId = roundAtEntry.callId
		const roundOrder = roundAtEntry.order
		const token = roundAtEntry.claimed.token
		const claimedAt = roundAtEntry.claimed.at.getTime()
		const queuedAt = roundAtEntry.queued.at.getTime()
		transaction.finalGuards.push(() => {
			const call = this.#visibleCall(callId, transaction)
			const round = this.#visibleRound(key, transaction)
			if (!call || !round || round.callId !== callId || round.order !== roundOrder)
				throw new ClaimAuthorityError('Call or Round changed before transaction commit')
			if (this.#latestOrder(callId, transaction) !== roundOrder)
				throw new ClaimAuthorityError('Round was superseded before transaction commit')
			if (
				!round.claimed ||
				round.claimed.token !== token ||
				round.claimed.at.getTime() !== claimedAt ||
				round.queued.at.getTime() !== queuedAt
			)
				throw new ClaimAuthorityError('claim identity or queue age changed before transaction commit')
			if (round.claimed.heartbeat.expires.getTime() <= this.#now().getTime())
				throw new ClaimAuthorityError('claim expired before transaction commit')
			this.#validateSettlement(transaction, key, call, round)
		})
	}

	#validateSettlement = (transaction: Transaction, key: string, call: Call, round: Round): void => {
		if (round.settled && !transaction.settledRoundKeys.has(key))
			throw new ClaimAuthorityError('Round settlement was not authorized by this transaction')
		if (round.settled && round.settled.outcome.status !== 'pause') {
			if (!transaction.terminalRoundKeys.has(key) || !transaction.terminalCallKeys.has(key))
				throw new ClaimAuthorityError('terminal Round and Call must settle in this transaction')
			if (call.settled && !isDeepStrictEqual(round.settled.outcome, call.settled.outcome))
				throw new ClaimAuthorityError('terminal Round and Call outcomes do not match')
		} else if (call.settled) {
			throw new ClaimAuthorityError('Call cannot settle without a matching terminal Round')
		}
		if (
			round.settled?.outcome.status === 'pause' &&
			round.settled.outcome.pause.type === 'schedule' &&
			!transaction.wakeupIntents.has(key)
		)
			throw new ClaimAuthorityError('scheduled pause requires a matching wakeup intent')
	}

	#visibleCall = (id: string, transaction: Transaction | undefined): Call | undefined =>
		transaction?.calls.get(id) ?? this.#calls.get(id)

	#visibleRound = (key: string, transaction: Transaction | undefined): Round | undefined =>
		transaction?.rounds.get(key) ?? this.#rounds.get(key)

	#visibleCalls = (transaction: Transaction | undefined): Call[] => {
		const visible = new Map(this.#calls)
		for (const [id, call] of transaction?.calls ?? []) visible.set(id, call)
		return [...visible.values()]
	}

	#visibleRounds = (transaction: Transaction | undefined): Round[] => {
		const visible = new Map(this.#rounds)
		for (const [key, round] of transaction?.rounds ?? []) visible.set(key, round)
		return [...visible.values()]
	}

	#now = (): Date => new Date(Date.now())
}

function roundKey(callId: string, order: number): string {
	return `${callId}\u0000${order}`
}
