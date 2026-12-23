import { randomUUID } from 'node:crypto'

import type { Result } from '@gorchestra/core'
import type {
	ChildOutcome,
	ChildOutcomeError,
	ChildRequest,
	LoadResult,
	NodeReference,
	NodeResolver,
	JSONValue,
} from '@gorchestra/nodes'

import type {
	Call,
	CallWithRounds,
	CreateCallData,
	EngineError,
	RawStoreOutcome,
	SettledStoreOutcome,
	TerminalStoreOutcome,
	Round,
	Store,
} from '../store/index.js'
import { StoreRefusalError } from '../store/index.js'
import { ClaimScope } from './claim.js'

export type EngineConfiguration = {
	store: Store
	resolver: NodeResolver
	heartbeat: { intervalMs: number; timeoutMs: number }
}

export type AdmitRequest = { node: NodeReference; input?: JSONValue }
type ClaimContext = { call: Call; roundOrder: number; token: string; scope: ClaimScope }
type Acquisition = { status: 'empty' } | ({ status: 'acquired' } & ClaimContext)
type AcquisitionResult = Result<Acquisition, EngineError>
type WorkEntryResult<Value> = { status: 'empty' } | { status: 'entered'; value: Value }

type ConsumerState = {
	stopping: boolean
	wakeGeneration: number
	wake: (() => void) | undefined
	timer: ReturnType<typeof setTimeout> | undefined
	waiting: boolean
	stop: () => void
	attempt: Promise<unknown> | undefined
}

const consumerScanIntervalMs = 1_000

export abstract class Engine {
	protected readonly store: Store
	protected readonly resolver: NodeResolver
	private readonly heartbeat: { intervalMs: number; timeoutMs: number }
	private readonly consumers = new Set<ConsumerState>()

	constructor(configuration: EngineConfiguration) {
		const { intervalMs, timeoutMs } = configuration.heartbeat
		if (
			!Number.isFinite(intervalMs) ||
			intervalMs <= 0 ||
			!Number.isFinite(timeoutMs) ||
			timeoutMs <= 0 ||
			intervalMs >= timeoutMs
		)
			throw new TypeError(
				'Heartbeat interval and timeout must be finite, positive, and interval must be less than timeout',
			)
		this.store = configuration.store
		this.resolver = configuration.resolver
		this.heartbeat = { intervalMs, timeoutMs }
	}

	admit = async (request: AdmitRequest): Promise<Result<{ id: string }, EngineError>> => {
		let resolved: Awaited<ReturnType<NodeResolver['resolve']>>
		try {
			resolved = await this.resolver.resolve(request.node)
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}
		if (resolved.status === 'failure')
			return { ok: false, error: { type: 'resolution', node: request.node, cause: resolved.error } }

		const data: CreateCallData =
			request.input === undefined
				? { node: resolved.reference, tree: [] }
				: { node: resolved.reference, input: request.input, tree: [] }
		let id: string
		try {
			id = await this.store.tx(() => this.store.createCall(data))
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}

		try {
			await this.publish()
		} catch {
			return { ok: true, value: { id } }
		}
		return { ok: true, value: { id } }
	}

	resume = async (callId: string, roundOrder: number): Promise<Result<boolean, EngineError>> => {
		let created: boolean
		try {
			const result = await this.store.tx(async (): Promise<Result<boolean, EngineError>> => {
				const snapshot = await this.store.getCallWithRounds(callId)
				if (!snapshot || !snapshot.rounds.some((round) => round.order === roundOrder))
					return { ok: false, error: { type: 'not-found', target: { type: 'round', callId, roundOrder } } }
				return { ok: true, value: await this.appendEligibleSuccessor(snapshot, roundOrder) }
			})
			if (!result.ok) return result
			created = result.value
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}
		if (created) {
			try {
				await this.publish()
			} catch {
				return { ok: true, value: created }
			}
		}
		return { ok: true, value: created }
	}

	private appendEligibleSuccessor = async (snapshot: CallWithRounds, roundOrder: number): Promise<boolean> => {
		if (snapshot.call.settled) return false
		const { latest, execution } = this.inspectHistory(snapshot.rounds)
		if (!latest || latest.order !== roundOrder || latest.settled?.outcome.status !== 'pause') return false
		const children = await this.store.getChildCalls(snapshot.call.id)
		if (children.some((child) => !child.settled)) return false
		switch (latest.settled.outcome.pause.type) {
			case 'wait':
			case 'call':
				break
			case 'schedule':
				if (
					!execution ||
					!(await this.store.isDue(
						new Date(execution.executed.at.getTime() + latest.settled.outcome.pause.duration),
					))
				)
					return false
				break
			default:
				throw new Error('Unexpected pause type')
		}
		await this.store.createRound(snapshot.call.id, latest.order + 1)
		return true
	}

	private inspectHistory = (rounds: Round[]) => {
		let latest: Round | undefined
		let settled: Round | undefined
		let execution: Extract<Round, { executed: unknown }> | undefined
		for (const round of rounds) {
			if (!latest || round.order > latest.order) latest = round
			if (round.settled && (!settled || round.order > settled.order)) settled = round
			if (round.executed && (!execution || round.order > execution.order)) execution = round
		}
		return { latest, settled, execution }
	}

	private saveTerminal = async (
		{ call, roundOrder, token }: ClaimContext,
		outcome: TerminalStoreOutcome,
	): Promise<void> => {
		await this.store.saveRoundSettled(call.id, roundOrder, token, outcome)
		await this.store.saveCallSettled(call.id, roundOrder, token, outcome)
		const parentId = call.tree.at(-1)?.id
		if (parentId === undefined) return
		const parent = await this.store.getCallWithRounds(parentId)
		if (!parent) return
		const { latest } = this.inspectHistory(parent.rounds)
		if (latest) await this.appendEligibleSuccessor(parent, latest.order)
	}

	private settleClaim = async (
		claim: ClaimContext,
		node: Extract<LoadResult, { status: 'success' }>['node'],
		raw: RawStoreOutcome,
	): Promise<Result<{ status: 'terminal' | 'paused' }, EngineError>> => {
		const staged = await claim.scope.transaction(
			async () => {
				const outcome = node.settle({ getOutput: () => raw }) as SettledStoreOutcome
				switch (outcome.status) {
					case 'success':
					case 'error':
					case 'failure':
						await this.saveTerminal(claim, outcome)
						return { status: 'terminal' as const }
					case 'pause':
						switch (outcome.pause.type) {
							case 'wait':
								await this.store.saveRoundSettled(claim.call.id, claim.roundOrder, claim.token, outcome)
								return { status: 'paused' as const }
							case 'schedule':
								await this.store.saveRoundSettled(claim.call.id, claim.roundOrder, claim.token, outcome)
								await this.store.scheduleWakeup(claim.call.id, claim.roundOrder)
								return { status: 'paused' as const }
							case 'call': {
								const children = await this.store.getChildCalls(claim.call.id)
								const duplicates = Object.keys(outcome.pause.children).filter((key) =>
									children.some((child) => child.tree.at(-1)?.key === key),
								)
								if (duplicates.length > 0) {
									await this.saveTerminal(claim, {
										status: 'failure',
										error: { code: 'child-duplicate', keys: duplicates },
									})
									return { status: 'terminal' as const }
								}
								return {
									status: 'children' as const,
									outcome,
									requests: Object.entries(outcome.pause.children),
								}
							}
							default:
								throw new Error('Unexpected pause type')
						}
					default:
						throw new Error('Unexpected settlement outcome')
				}
			},
			(value) => value.status !== 'children',
		)
		if (!staged.ok) return staged
		if (staged.value.status !== 'children') return { ok: true, value: staged.value }
		const { outcome, requests } = staged.value
		let resolved: { key: string; request: ChildRequest; result: Awaited<ReturnType<NodeResolver['resolve']>> }[]
		try {
			resolved = await Promise.all(
				requests.map(async ([key, request]) => ({
					key,
					request,
					result: await this.resolver.resolve(request.node),
				})),
			)
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}
		return claim.scope.transaction(async () => {
			const children = await this.store.getChildCalls(claim.call.id)
			const duplicates = requests
				.map(([key]) => key)
				.filter((key) => children.some((child) => child.tree.at(-1)?.key === key))
			if (duplicates.length > 0) {
				await this.saveTerminal(claim, {
					status: 'failure',
					error: { code: 'child-duplicate', keys: duplicates },
				})
				return { status: 'terminal' as const }
			}
			const failures = resolved.flatMap(({ key, request, result }) =>
				result.status === 'failure' ? [{ key, node: request.node, cause: result.error }] : [],
			)
			if (failures.length > 0) {
				await this.saveTerminal(claim, { status: 'failure', error: { code: 'child-resolution', failures } })
				return { status: 'terminal' as const }
			}
			await this.store.saveRoundSettled(claim.call.id, claim.roundOrder, claim.token, outcome)
			for (const { key, request, result } of resolved) {
				switch (result.status) {
					case 'success':
						await this.store.createCall({
							node: result.reference,
							...(request.input === undefined ? {} : { input: request.input }),
							tree: [...claim.call.tree, { id: claim.call.id, from: claim.roundOrder, key }],
						})
						break
					case 'failure':
						throw new Error('Failed child resolution escaped validation')
					default:
						throw new Error('Unexpected resolution result')
				}
			}
			return { status: 'paused' as const }
		}, true)
	}

	private reconcile = async (): Promise<void> => {
		const candidates = await this.store.getClaimedRounds()
		for (const candidate of candidates) {
			await this.store.tx(async () => {
				const snapshot = await this.store.getCallWithRounds(candidate.callId)
				if (!snapshot || snapshot.call.settled) return
				const { latest } = this.inspectHistory(snapshot.rounds)
				if (
					!latest ||
					latest.order !== candidate.order ||
					!latest.claimed ||
					latest.settled ||
					!(await this.store.isDue(latest.claimed.heartbeat.expires))
				)
					return
				await this.store.createRound(candidate.callId, latest.order + 1)
			})
		}
	}

	private acquireOldest = async (): Promise<AcquisitionResult> => {
		for (;;) {
			let candidate: { callId: string; order: number } | null
			try {
				candidate = await this.store.getQueuedRound()
			} catch {
				return { ok: false, error: { type: 'storage' } }
			}
			if (candidate === null) return { ok: true, value: { status: 'empty' } }

			const token = randomUUID()
			let claimed: { call: Call } | null
			try {
				claimed = await this.store.tx(async () => {
					const snapshot = await this.store.getCallWithRounds(candidate.callId)
					if (!snapshot || snapshot.call.settled) return null
					let latest: Round | undefined
					for (const round of snapshot.rounds) {
						if (round.callId === candidate.callId && (!latest || round.order > latest.order)) latest = round
					}
					if (
						!latest ||
						latest.order !== candidate.order ||
						latest.claimed !== undefined ||
						latest.settled !== undefined
					)
						return null
					const acquired = await this.store.saveRoundClaimed(
						candidate.callId,
						candidate.order,
						token,
						this.heartbeat.timeoutMs,
					)
					return acquired ? { call: snapshot.call } : null
				})
			} catch {
				return { ok: false, error: { type: 'storage' } }
			}
			if (claimed === null) continue

			const scope = new ClaimScope(
				this.store,
				candidate.callId,
				candidate.order,
				token,
				this.heartbeat.intervalMs,
				this.heartbeat.timeoutMs,
			)
			return {
				ok: true,
				value: {
					status: 'acquired',
					call: claimed.call,
					roundOrder: candidate.order,
					token,
					scope,
				},
			}
		}
	}

	private runInitialRoot = async ({
		call,
		roundOrder,
		token,
		scope,
	}: ClaimContext): Promise<Result<{ status: 'terminal' | 'paused' }, EngineError>> => {
		let history: CallWithRounds | null
		try {
			history = await this.store.getCallWithRounds(call.id)
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}
		if (!history) return { ok: false, error: { type: 'storage' } }
		const { settled: previous, execution: retainedExecution } = this.inspectHistory(history.rounds)
		const pending =
			retainedExecution && retainedExecution.order > (previous?.order ?? -1) ? retainedExecution : undefined
		let loaded: Awaited<ReturnType<NodeResolver['load']>>
		try {
			loaded = await this.resolver.load(call.admitted.node)
		} catch {
			return { ok: false, error: { type: 'storage' } }
		}
		if (loaded.status === 'failure') {
			return this.failClaim(
				{ call, roundOrder, token, scope },
				{
					status: 'failure',
					error: { code: 'resolution', node: call.admitted.node, cause: loaded.error },
				},
			)
		}
		if (pending) return this.settleClaim({ call, roundOrder, token, scope }, loaded.node, pending.executed.outcome)
		if (call.prepared && (!previous || previous.order !== roundOrder - 1)) {
			return this.failClaim(
				{ call, roundOrder, token, scope },
				{ status: 'failure', error: { code: 'interrupted' } },
			)
		}

		const preparation = call.prepared
			? { ok: true as const, value: { status: 'prepared' as const, input: call.prepared.input } }
			: await scope.transaction(async () => {
					const result = loaded.node.prepare({ getInput: () => call.admitted.input })
					if (result.status === 'failure') return { status: 'failure' as const, error: result.error }
					const preparedInput =
						'input' in result && result.input !== undefined ? { input: result.input as JSONValue } : {}
					await this.store.saveCallPrepared(call.id, roundOrder, token, preparedInput)
					return { status: 'prepared' as const, input: 'input' in result ? result.input : undefined }
				})
		if (!preparation.ok) return { ok: false, error: preparation.error }
		if (preparation.value.status === 'failure') {
			return this.failClaim(
				{ call, roundOrder, token, scope },
				{ status: 'failure', error: preparation.value.error },
			)
		}

		const rawOutcome: RawStoreOutcome = (await loaded.node.execute({
			getInput: () => preparation.value.input,
			getTurn: () =>
				previous?.settled?.outcome.status === 'pause'
					? { type: 'resume', continuation: previous.settled.outcome.continuation }
					: { type: 'start' },
			getChildOutcome: (key) => this.getChildOutcome({ call, roundOrder, token, scope }, key),
		})) as RawStoreOutcome
		const execution = await scope.transaction(() =>
			this.store.saveRoundExecuted(call.id, roundOrder, token, rawOutcome),
		)
		if (!execution.ok) return execution
		return this.settleClaim({ call, roundOrder, token, scope }, loaded.node, rawOutcome)
	}

	private failClaim = async (
		claim: ClaimContext,
		outcome: Extract<TerminalStoreOutcome, { status: 'failure' }>,
	): Promise<Result<{ status: 'terminal' }, EngineError>> => {
		const saved = await claim.scope.transaction(() => this.saveTerminal(claim, outcome), true)
		return saved.ok ? { ok: true, value: { status: 'terminal' } } : saved
	}

	private getChildOutcome = async (
		{ call, roundOrder, token, scope }: ClaimContext,
		key: string,
	): Promise<Result<ChildOutcome, ChildOutcomeError>> => {
		const child = await scope.transaction(async () => {
			const current = await this.store.getCallWithRounds(call.id)
			if (!current || current.call.settled) {
				throw new StoreRefusalError('child outcome read: Call is missing or settled')
			}
			const { latest } = this.inspectHistory(current.rounds)
			if (
				!latest?.claimed ||
				latest.order !== roundOrder ||
				latest.claimed.token !== token ||
				(await this.store.isDue(latest.claimed.heartbeat.expires))
			) {
				throw new StoreRefusalError('child outcome read: claim is not live and current')
			}
			return this.store.getChildCall(call.id, key)
		})
		if (!child.ok) return child
		if (!child.value)
			return { ok: false, error: { type: 'not-found', target: { type: 'child', parent: call.id, key } } }
		return { ok: true, value: child.value.settled?.outcome ?? { status: 'pending' } }
	}

	private consumeAttempt = async (state: ConsumerState): Promise<boolean> => {
		let closeFailure: { type: 'storage' } | { type: 'claim-lost' } | undefined
		const attempt = this.enterClaimedWork(
			(context) => this.runInitialRoot(context),
			(failure) => {
				closeFailure = failure
			},
		)
		state.attempt = attempt
		let result: Awaited<typeof attempt>
		try {
			result = await attempt
		} finally {
			state.attempt = undefined
		}
		if (!result.ok || result.value.status === 'empty') {
			if (closeFailure) throw new Error('Claim drain failed', { cause: closeFailure })
			return false
		}
		const outcome = result.value.value
		if (!outcome.ok) {
			if (closeFailure && closeFailure.type !== outcome.error.type)
				throw new Error('Claim drain failed', { cause: closeFailure })
			return false
		}
		if (closeFailure) throw new Error('Claim drain failed after committed work', { cause: closeFailure })
		try {
			await this.publish()
		} catch {
			return true
		}
		return true
	}

	private enterClaimedWork = async <Value>(
		operation: (context: ClaimContext) => Promise<Value>,
		onClose?: (failure: { type: 'storage' } | { type: 'claim-lost' } | undefined) => void,
	): Promise<Result<WorkEntryResult<Value>, EngineError>> => {
		const acquired = await this.acquireOldest()
		if (!acquired.ok) return acquired
		if (acquired.value.status === 'empty') return { ok: true, value: { status: 'empty' } }
		try {
			const entered = await operation(acquired.value)
			return { ok: true, value: { status: 'entered', value: entered } }
		} finally {
			const failure = await acquired.value.scope.close()
			onClose?.(failure)
		}
	}

	consume = async (): Promise<void> => {
		const state: ConsumerState = {
			stopping: false,
			wakeGeneration: 0,
			wake: undefined,
			timer: undefined,
			waiting: false,
			attempt: undefined,
			stop: () => {
				state.stopping = true
				state.wakeGeneration += 1
				state.wake?.()
			},
		}
		const signal = () => {
			state.wakeGeneration += 1
			if (state.waiting) state.wake?.()
		}
		this.consumers.add(state)
		let unsubscribe: (() => void | Promise<void>) | undefined
		let subscriptionUnavailable = false
		const subscribe = async () => {
			try {
				unsubscribe = await this.subscribe(signal)
				subscriptionUnavailable = false
			} catch {
				subscriptionUnavailable = true
			}
		}
		let cleanupFailure: Error | undefined
		let reconciliation: Promise<void> | undefined
		const reconcile = () => {
			if (!reconciliation && !state.stopping) {
				const pending = this.reconcile()
					.catch(() => {})
					.finally(() => {
						if (reconciliation === pending) reconciliation = undefined
					})
				reconciliation = pending
			}
			return reconciliation
		}
		let reconciliationTimer: ReturnType<typeof setInterval> | undefined
		try {
			if (!state.stopping) await subscribe()
			reconciliationTimer = setInterval(() => {
				void reconcile()
			}, consumerScanIntervalMs)
			await this.runConsumerLoop(state, reconcile, subscribe, () => subscriptionUnavailable)
		} catch (error) {
			cleanupFailure = error instanceof Error ? error : new Error('Consumer loop failed', { cause: error })
		}
		state.stop()
		if (reconciliationTimer) clearInterval(reconciliationTimer)
		if (reconciliation) await reconciliation
		const unsubscribeFailure = await this.drainConsumer(state, unsubscribe)
		if (cleanupFailure) throw cleanupFailure
		if (unsubscribeFailure) throw unsubscribeFailure
	}

	private runConsumerLoop = async (
		state: ConsumerState,
		reconcile: () => Promise<void> | undefined,
		subscribe: () => Promise<void>,
		subscriptionUnavailable: () => boolean,
	): Promise<void> => {
		let retrySubscription = false
		while (!state.stopping) {
			if (retrySubscription) {
				retrySubscription = false
				await subscribe()
			}
			if (state.stopping) break
			await reconcile()
			if (state.stopping) break
			const scannedGeneration = state.wakeGeneration
			if (await this.consumeAttempt(state)) continue
			if (state.stopping || state.wakeGeneration !== scannedGeneration) continue
			await new Promise<void>((resolve) => {
				state.wake = resolve
				state.waiting = true
				state.timer = setTimeout(resolve, consumerScanIntervalMs)
			})
			if (state.timer) clearTimeout(state.timer)
			state.timer = undefined
			state.waiting = false
			state.wake = undefined
			retrySubscription = subscriptionUnavailable()
		}
	}

	private drainConsumer = async (
		state: ConsumerState,
		unsubscribe: (() => void | Promise<void>) | undefined,
	): Promise<Error | undefined> => {
		if (state.timer) clearTimeout(state.timer)
		state.timer = undefined
		state.waiting = false
		state.wake = undefined
		if (state.attempt) await Promise.allSettled([state.attempt])
		let failure: Error | undefined
		if (unsubscribe) {
			try {
				await unsubscribe()
			} catch (error) {
				failure = error instanceof Error ? error : new Error('Consumer unsubscribe failed', { cause: error })
			}
		}
		this.consumers.delete(state)
		return failure
	}

	private stopConsumers = (): void => {
		for (const state of this.consumers) state.stop()
	}

	protected abstract publish(): Promise<void>
	protected abstract subscribe(onWork: () => void): Promise<() => void | Promise<void>>
}
