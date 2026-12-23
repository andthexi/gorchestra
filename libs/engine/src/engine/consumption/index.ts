import type { Result } from '../../result.js'
import type { EngineError } from '../../types/index.js'
import type { ClaimContext, ClaimFailure } from '../types.js'

export type AttemptResult = Result<unknown, EngineError>
export type EnterResult = Result<{ status: 'empty' } | { status: 'entered'; value: AttemptResult }, EngineError>
export type AttemptHandler = (
	operation: (context: ClaimContext) => Promise<AttemptResult>,
	onClose: (failure: ClaimFailure | undefined) => void,
) => Promise<EnterResult>

export type ConsumerState = {
	stopping: boolean
	wakeGeneration: number
	wake: (() => void) | undefined
	timer: ReturnType<typeof setTimeout> | undefined
	waiting: boolean
	stop: () => void
	attempt: Promise<unknown> | undefined
}

export async function consumeAttempt(
	state: ConsumerState,
	enter: AttemptHandler,
	runInitialRoot: (context: ClaimContext) => Promise<AttemptResult>,
	publish: () => Promise<void>,
): Promise<boolean> {
	let closeFailure: ClaimFailure | undefined
	const attempt = enter(runInitialRoot, (failure) => {
		closeFailure = failure
	})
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
		await publish()
	} catch {
		return true
	}
	return true
}

export function createConsumer(configuration: {
	enter: AttemptHandler
	runInitialRoot: (context: ClaimContext) => Promise<AttemptResult>
	reconcile: () => Promise<void>
	publish: () => Promise<void>
	subscribe: (onWork: () => void) => Promise<() => void | Promise<void>>
}) {
	const state: ConsumerState = {
		stopping: false,
		wakeGeneration: 0,
		wake: undefined,
		timer: undefined,
		waiting: false,
		stop: () => {
			state.stopping = true
			state.wakeGeneration += 1
			state.wake?.()
		},
		attempt: undefined,
	}
	const signal = () => {
		state.wakeGeneration += 1
		if (state.waiting) state.wake?.()
	}
	let unsubscribe: (() => void | Promise<void>) | undefined
	let subscriptionUnavailable = false
	const subscribe = async () => {
		try {
			unsubscribe = await configuration.subscribe(signal)
			subscriptionUnavailable = false
		} catch {
			subscriptionUnavailable = true
		}
	}
	let cleanupFailure: Error | undefined
	let reconciliation: Promise<void> | undefined
	const reconcile = () => {
		if (!reconciliation && !state.stopping) {
			const pending = configuration
				.reconcile()
				.catch(() => {})
				.finally(() => {
					if (reconciliation === pending) reconciliation = undefined
				})
			reconciliation = pending
		}
		return reconciliation
	}
	const run = async (): Promise<void> => {
		let reconciliationTimer: ReturnType<typeof setInterval> | undefined
		try {
			if (!state.stopping) await subscribe()
			reconciliationTimer = setInterval(() => void reconcile(), 1_000)
			let retrySubscription = false
			while (!state.stopping) {
				if (retrySubscription) {
					retrySubscription = false
					await subscribe()
				}
				await reconcile()
				if (!state.stopping) retrySubscription = await scan(state, configuration, subscriptionUnavailable)
			}
		} catch (error) {
			cleanupFailure = error instanceof Error ? error : new Error('Consumer loop failed', { cause: error })
		}
		state.stop()
		if (reconciliationTimer) clearInterval(reconciliationTimer)
		if (reconciliation) await reconciliation
		const unsubscribeFailure = await drainConsumer(state, unsubscribe)
		if (cleanupFailure) throw cleanupFailure
		if (unsubscribeFailure) throw unsubscribeFailure
	}
	return { run, stop: state.stop, state }
}

async function scan(
	state: ConsumerState,
	configuration: {
		enter: AttemptHandler
		runInitialRoot: (context: ClaimContext) => Promise<AttemptResult>
		publish: () => Promise<void>
	},
	subscriptionUnavailable: boolean,
): Promise<boolean> {
	const scannedGeneration = state.wakeGeneration
	if (await consumeAttempt(state, configuration.enter, configuration.runInitialRoot, configuration.publish))
		return false
	return (await waitForWork(state, scannedGeneration)) && subscriptionUnavailable
}

async function waitForWork(state: ConsumerState, scannedGeneration: number): Promise<boolean> {
	if (state.stopping || state.wakeGeneration !== scannedGeneration) return false
	await new Promise<void>((resolve) => {
		state.wake = resolve
		state.waiting = true
		state.timer = setTimeout(resolve, 1_000)
	})
	if (state.timer) clearTimeout(state.timer)
	state.timer = undefined
	state.waiting = false
	state.wake = undefined
	return true
}

async function drainConsumer(
	state: ConsumerState,
	unsubscribe: (() => void | Promise<void>) | undefined,
): Promise<Error | undefined> {
	if (state.timer) clearTimeout(state.timer)
	state.timer = undefined
	state.waiting = false
	state.wake = undefined
	if (state.attempt) await Promise.allSettled([state.attempt])
	if (!unsubscribe) return undefined
	try {
		await unsubscribe()
		return undefined
	} catch (error) {
		return error instanceof Error ? error : new Error('Consumer unsubscribe failed', { cause: error })
	}
}
