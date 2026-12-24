import type { NodeResolver } from '@gorchestra/nodes'
import { v } from 'valleyed'

import type { Result } from '../result.js'
import type { CallWithRounds, EngineError, Store, TerminalStoreOutcome } from '../types/index.js'
import { admit as admitCall } from './admission/index.js'
import { enterClaimedWork } from './claims/index.js'
import { createConsumer } from './consumption/index.js'
import { runInitialRoot } from './execution/index.js'
import { inspectHistory, reconcile } from './recovery/index.js'
import { appendEligibleSuccessor } from './resumption/append-eligible-successor.js'
import { resume as resumeCall } from './resumption/index.js'
import { failClaim, getChildOutcome, saveTerminal, settleClaim } from './settlement/index.js'
import type { AdmitRequest, ClaimContext, EngineConfiguration } from './types.js'

export type { AdmitRequest, EngineConfiguration } from './types.js'

const heartbeatMessage =
	'Heartbeat interval and timeout must be finite, positive, and interval must be less than timeout'
const heartbeatPipe = v
	.any<EngineConfiguration['heartbeat']>()
	.pipe(
		v.custom(
			({ intervalMs, timeoutMs }) =>
				Number.isFinite(intervalMs) &&
				intervalMs > 0 &&
				Number.isFinite(timeoutMs) &&
				timeoutMs > 0 &&
				intervalMs < timeoutMs,
			heartbeatMessage,
		),
	)

export abstract class Engine {
	protected readonly store: Store
	protected readonly resolver: NodeResolver
	#heartbeat: { intervalMs: number; timeoutMs: number }

	constructor(configuration: EngineConfiguration) {
		const heartbeat = v.validate(heartbeatPipe, configuration.heartbeat)
		if (!heartbeat.valid) throw new TypeError(heartbeatMessage)
		const { intervalMs, timeoutMs } = heartbeat.value
		this.store = configuration.store
		this.resolver = configuration.resolver
		this.#heartbeat = { intervalMs, timeoutMs }
	}

	admit = (request: AdmitRequest): Promise<Result<{ id: string }, EngineError>> =>
		admitCall(this.store, this.resolver, () => this.publish(), request)

	resume = (callId: string, roundOrder: number): Promise<Result<boolean, EngineError>> =>
		resumeCall(this.store, callId, roundOrder, () => this.publish())

	consume = async (): Promise<void> => {
		const appendSuccessor = (snapshot: CallWithRounds, order: number) =>
			appendEligibleSuccessor(this.store, snapshot, order)
		const save = (claim: ClaimContext, outcome: TerminalStoreOutcome) =>
			saveTerminal(this.store, claim, outcome, appendSuccessor, inspectHistory)
		const settle = (
			claim: ClaimContext,
			node: Parameters<typeof settleClaim>[3],
			raw: Parameters<typeof settleClaim>[4],
		) => settleClaim(this.store, this.resolver, claim, node, raw, appendSuccessor, inspectHistory)
		const fail = (claim: ClaimContext, outcome: Parameters<typeof failClaim>[1]) => failClaim(claim, outcome, save)
		const childOutcome = (claim: ClaimContext, key: string) =>
			getChildOutcome(this.store, claim, key, inspectHistory)
		const execute = (claim: ClaimContext) =>
			runInitialRoot(claim, {
				store: this.store,
				resolver: this.resolver,
				inspectHistory,
				settleClaim: settle,
				failClaim: fail,
				getChildOutcome: childOutcome,
			})
		const consumer = createConsumer({
			enter: (operation, onClose) => enterClaimedWork(this.store, this.#heartbeat, operation, onClose),
			runInitialRoot: execute,
			reconcile: () => reconcile(this.store),
			publish: () => this.publish(),
			subscribe: (onWork) => this.subscribe(onWork),
		})
		await consumer.run()
	}

	protected abstract publish(): Promise<void>
	protected abstract subscribe(onWork: () => void): Promise<() => void | Promise<void>>
}
