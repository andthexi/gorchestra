import type { CallWithRounds, Store } from '../../types/index.js'
import { inspectHistory } from '../recovery/index.js'

export async function appendEligibleSuccessor(
	store: Store,
	snapshot: CallWithRounds,
	roundOrder: number,
): Promise<boolean> {
	if (snapshot.call.settled) return false
	const { latest, execution } = inspectHistory(snapshot.rounds)
	if (!latest || latest.order !== roundOrder || latest.settled?.outcome.status !== 'pause') return false
	const children = await store.getChildCalls(snapshot.call.id)
	if (children.some((child) => !child.settled)) return false
	switch (latest.settled.outcome.pause.type) {
		case 'wait':
		case 'call':
			break
		case 'schedule':
			if (
				!execution ||
				!(await store.isDue(new Date(execution.executed.at.getTime() + latest.settled.outcome.pause.duration)))
			)
				return false
			break
		default:
			throw new Error('Unexpected pause type')
	}
	await store.createRound(snapshot.call.id, latest.order + 1)
	return true
}
