import type { Result } from '../../result.js'
import type { EngineError, Store } from '../../types/index.js'
import { appendEligibleSuccessor } from './append-eligible-successor.js'

export async function resume(
	store: Store,
	callId: string,
	roundOrder: number,
	publish: () => Promise<void>,
): Promise<Result<boolean, EngineError>> {
	let created: boolean
	try {
		const result = await store.tx(async (): Promise<Result<boolean, EngineError>> => {
			const snapshot = await store.getCallWithRounds(callId)
			if (!snapshot || !snapshot.rounds.some((round) => round.order === roundOrder))
				return { ok: false, error: { type: 'not-found', target: { type: 'round', callId, roundOrder } } }
			return { ok: true, value: await appendEligibleSuccessor(store, snapshot, roundOrder) }
		})
		if (!result.ok) return result
		created = result.value
	} catch {
		return { ok: false, error: { type: 'storage' } }
	}
	if (created) {
		try {
			await publish()
		} catch {
			return { ok: true, value: created }
		}
	}
	return { ok: true, value: created }
}
