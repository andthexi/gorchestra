import type { Round, Store } from '../../types/index.js'

export function inspectHistory(rounds: Round[]) {
	let latest: Round | undefined
	let settled: Round | undefined
	let execution: Extract<Round, { executed: unknown }> | undefined
	for (const round of rounds) {
		if (!latest || round.order > latest.order) latest = round
		if (round.settled && (!settled || round.order > settled.order)) settled = round
		if ('executed' in round && round.executed && (!execution || round.order > execution.order)) execution = round
	}
	return { latest, settled, execution }
}

export async function reconcile(store: Store): Promise<void> {
	const candidates = await store.getClaimedRounds()
	for (const candidate of candidates) {
		await store.tx(async () => {
			const snapshot = await store.getCallWithRounds(candidate.callId)
			if (!snapshot || snapshot.call.settled) return
			const { latest } = inspectHistory(snapshot.rounds)
			if (
				!latest ||
				latest.order !== candidate.order ||
				!latest.claimed ||
				latest.settled ||
				!(await store.isDue(latest.claimed.heartbeat.expires))
			)
				return
			await store.createRound(candidate.callId, latest.order + 1)
		})
	}
}
