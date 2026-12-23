import type { ChildOutcome, ChildOutcomeError, JSONValue, LoadResult, NodeResolver } from '@gorchestra/nodes'

import type { Result } from '../../result.js'
import type {
	Store,
	CallWithRounds,
	EngineError,
	Round,
	RawStoreOutcome,
	TerminalStoreOutcome,
} from '../../types/index.js'
import type { ClaimContext } from '../types.js'

export async function runInitialRoot(
	claim: ClaimContext,
	dependencies: {
		store: Store
		resolver: NodeResolver
		inspectHistory: (rounds: Round[]) => {
			latest: Round | undefined
			settled: Round | undefined
			execution: Extract<Round, { executed: unknown }> | undefined
		}
		settleClaim: (
			claim: ClaimContext,
			node: Extract<LoadResult, { status: 'success' }>['node'],
			raw: RawStoreOutcome,
		) => Promise<Result<{ status: 'terminal' | 'paused' }, ChildOutcomeError>>
		failClaim: (
			claim: ClaimContext,
			outcome: Extract<TerminalStoreOutcome, { status: 'failure' }>,
		) => Promise<Result<{ status: 'terminal' }, EngineError>>
		getChildOutcome: (claim: ClaimContext, key: string) => Promise<Result<ChildOutcome, ChildOutcomeError>>
	},
): Promise<Result<{ status: 'terminal' | 'paused' }, EngineError>> {
	const { store, resolver, inspectHistory, settleClaim, failClaim, getChildOutcome } = dependencies
	let history: CallWithRounds | null
	try {
		history = await store.getCallWithRounds(claim.call.id)
	} catch {
		return { ok: false, error: { type: 'storage' } }
	}
	if (!history) return { ok: false, error: { type: 'storage' } }
	const { settled: previous, execution: retainedExecution } = inspectHistory(history.rounds)
	const pending =
		retainedExecution && retainedExecution.order > (previous?.order ?? -1) ? retainedExecution : undefined
	let loaded: Awaited<ReturnType<NodeResolver['load']>>
	try {
		loaded = await resolver.load(claim.call.admitted.node)
	} catch {
		return { ok: false, error: { type: 'storage' } }
	}
	if (loaded.status === 'failure')
		return failClaim(claim, {
			status: 'failure',
			error: { code: 'resolution', node: claim.call.admitted.node, cause: loaded.error },
		})
	if (pending) return settleClaim(claim, loaded.node, pending.executed.outcome)
	if (claim.call.prepared && (!previous || previous.order !== claim.roundOrder - 1))
		return failClaim(claim, { status: 'failure', error: { code: 'interrupted' } })

	const preparation = claim.call.prepared
		? { ok: true as const, value: { status: 'prepared' as const, input: claim.call.prepared.input } }
		: await claim.scope.transaction(async () => {
				const result = loaded.node.prepare({ getInput: () => claim.call.admitted.input })
				if (result.status === 'failure') return { status: 'failure' as const, error: result.error }
				const preparedInput =
					'input' in result && result.input !== undefined ? { input: result.input as JSONValue } : {}
				await store.saveCallPrepared(claim.call.id, claim.roundOrder, claim.token, preparedInput)
				return { status: 'prepared' as const, input: 'input' in result ? result.input : undefined }
			})
	if (!preparation.ok) return { ok: false, error: preparation.error }
	if (preparation.value.status === 'failure')
		return failClaim(claim, { status: 'failure', error: preparation.value.error })

	const rawOutcome: RawStoreOutcome = (await loaded.node.execute({
		getInput: () => preparation.value.input,
		getTurn: () =>
			previous?.settled?.outcome.status === 'pause'
				? { type: 'resume', continuation: previous.settled.outcome.continuation }
				: { type: 'start' },
		getChildOutcome: (key) => getChildOutcome(claim, key),
	})) as RawStoreOutcome
	const execution = await claim.scope.transaction(() =>
		store.saveRoundExecuted(claim.call.id, claim.roundOrder, claim.token, rawOutcome),
	)
	if (!execution.ok) return execution
	return settleClaim(claim, loaded.node, rawOutcome)
}
