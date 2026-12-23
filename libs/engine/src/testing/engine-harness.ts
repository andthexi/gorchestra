import type { NodeResolver } from '@gorchestra/nodes'

import { enterClaimedWork, acquireOldest } from '../engine/claims/index.js'
import { createConsumer, type ConsumerState } from '../engine/consumption/index.js'
import { runInitialRoot } from '../engine/execution/index.js'
import { inspectHistory, reconcile } from '../engine/recovery/index.js'
import { appendEligibleSuccessor } from '../engine/resumption/append-eligible-successor.js'
import { resume } from '../engine/resumption/index.js'
import { failClaim, getChildOutcome, saveTerminal, settleClaim } from '../engine/settlement/index.js'
import type { ClaimContext } from '../engine/types.js'
import type { CallWithRounds, Store } from '../types/index.js'

export function createEngineTestHarness(
	store: Store,
	resolver: NodeResolver,
	heartbeat: { intervalMs: number; timeoutMs: number },
	publish: () => Promise<void>,
	subscribe: (onWork: () => void) => Promise<() => void | Promise<void>>,
) {
	const consumers = new Set<ConsumerState>()
	const appendSuccessor = (snapshot: CallWithRounds, order: number) => appendEligibleSuccessor(store, snapshot, order)
	const save = (claim: ClaimContext, outcome: Parameters<typeof saveTerminal>[2]) =>
		saveTerminal(store, claim, outcome, appendSuccessor, inspectHistory)
	const settle = (
		claim: ClaimContext,
		node: Parameters<typeof settleClaim>[3],
		raw: Parameters<typeof settleClaim>[4],
	) => settleClaim(store, resolver, claim, node, raw, appendSuccessor, inspectHistory)
	const fail = (claim: ClaimContext, outcome: Parameters<typeof failClaim>[1]) => failClaim(claim, outcome, save)
	const childOutcome = (claim: ClaimContext, key: string) => getChildOutcome(store, claim, key, inspectHistory)
	const execute = (claim: ClaimContext) =>
		runInitialRoot(claim, {
			store,
			resolver,
			inspectHistory,
			settleClaim: settle,
			failClaim: fail,
			getChildOutcome: childOutcome,
		})
	const createRuntimeConsumer = () => {
		const consumer = createConsumer({
			enter: (operation, onClose) => enter(operation, onClose),
			runInitialRoot: execute,
			reconcile: () => reconcile(store),
			publish,
			subscribe,
		})
		consumers.add(consumer.state)
		return {
			...consumer,
			run: async () => {
				try {
					await consumer.run()
				} finally {
					consumers.delete(consumer.state)
				}
			},
		}
	}
	let enter = <Value>(
		operation: (claim: ClaimContext) => Promise<Value>,
		onClose?: (failure: { type: 'storage' | 'claim-lost' } | undefined) => void,
	) => enterClaimedWork(store, heartbeat, operation, onClose)
	return {
		resolver,
		subscribe,
		consumers,
		stopConsumers: () => {
			for (const state of consumers) state.stop()
		},
		acquireOldest: () => acquireOldest(store, heartbeat),
		get enterClaimedWork() {
			return enter
		},
		set enterClaimedWork(next) {
			enter = next
		},
		runInitialRoot: execute,
		settleClaim: settle,
		failClaim: fail,
		getChildOutcome: childOutcome,
		resume: (callId: string, roundOrder: number, publish: () => Promise<void>) =>
			resume(store, callId, roundOrder, publish),
		reconcile: () => reconcile(store),
		consume: () => {
			const consumer = createRuntimeConsumer()
			return { run: consumer.run, state: consumer.state }
		},
	}
}
