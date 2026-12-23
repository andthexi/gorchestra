import type { ChildOutcome, ChildOutcomeError, ChildRequest, LoadResult, NodeResolver } from '@gorchestra/nodes'

import { ClaimAuthorityError } from '../../claim-authority/index.js'
import type { Result } from '../../result.js'
import type {
	CallWithRounds,
	RawStoreOutcome,
	Round,
	SettledStoreOutcome,
	Store,
	TerminalStoreOutcome,
} from '../../types/index.js'
import type { ClaimContext } from '../types.js'

export async function saveTerminal(
	store: Store,
	context: ClaimContext,
	outcome: TerminalStoreOutcome,
	appendEligibleSuccessor: (snapshot: CallWithRounds, roundOrder: number) => Promise<boolean>,
	inspectHistory: (rounds: Round[]) => { latest: Round | undefined },
): Promise<void> {
	await store.saveRoundSettled(context.call.id, context.roundOrder, context.token, outcome)
	await store.saveCallSettled(context.call.id, context.roundOrder, context.token, outcome)
	const parentId = context.call.tree.at(-1)?.id
	if (parentId === undefined) return
	const parent = await store.getCallWithRounds(parentId)
	if (!parent) return
	const { latest } = inspectHistory(parent.rounds)
	if (latest) await appendEligibleSuccessor(parent, latest.order)
}

export async function settleClaim(
	store: Store,
	resolver: NodeResolver,
	claim: ClaimContext,
	node: Extract<LoadResult, { status: 'success' }>['node'],
	raw: RawStoreOutcome,
	appendEligibleSuccessor: (snapshot: CallWithRounds, roundOrder: number) => Promise<boolean>,
	inspectHistory: (rounds: Round[]) => { latest: Round | undefined },
): Promise<Result<{ status: 'terminal' | 'paused' }, ChildOutcomeError>> {
	const save = (context: ClaimContext, outcome: TerminalStoreOutcome) =>
		saveTerminal(store, context, outcome, appendEligibleSuccessor, inspectHistory)
	const staged = await claim.scope.transaction(
		async () => {
			const outcome = node.settle({ getOutput: () => raw }) as SettledStoreOutcome
			switch (outcome.status) {
				case 'success':
				case 'error':
				case 'failure':
					await save(claim, outcome)
					return { status: 'terminal' as const }
				case 'pause':
					switch (outcome.pause.type) {
						case 'wait':
							await store.saveRoundSettled(claim.call.id, claim.roundOrder, claim.token, outcome)
							return { status: 'paused' as const }
						case 'schedule':
							await store.saveRoundSettled(claim.call.id, claim.roundOrder, claim.token, outcome)
							await store.scheduleWakeup(claim.call.id, claim.roundOrder)
							return { status: 'paused' as const }
						case 'call': {
							const children = await store.getChildCalls(claim.call.id)
							const duplicates = Object.keys(outcome.pause.children).filter((key) =>
								children.some((child) => child.tree.at(-1)?.key === key),
							)
							if (duplicates.length > 0) {
								await save(claim, {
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
				result: await resolver.resolve(request.node),
			})),
		)
	} catch {
		return { ok: false, error: { type: 'storage' } }
	}
	return claim.scope.transaction(async () => {
		const children = await store.getChildCalls(claim.call.id)
		const duplicates = requests
			.map(([key]) => key)
			.filter((key) => children.some((child) => child.tree.at(-1)?.key === key))
		if (duplicates.length > 0) {
			await save(claim, { status: 'failure', error: { code: 'child-duplicate', keys: duplicates } })
			return { status: 'terminal' as const }
		}
		const failures = resolved.flatMap(({ key, request, result }) =>
			result.status === 'failure' ? [{ key, node: request.node, cause: result.error }] : [],
		)
		if (failures.length > 0) {
			await save(claim, { status: 'failure', error: { code: 'child-resolution', failures } })
			return { status: 'terminal' as const }
		}
		await store.saveRoundSettled(claim.call.id, claim.roundOrder, claim.token, outcome)
		for (const { key, request, result } of resolved) {
			switch (result.status) {
				case 'success':
					await store.createCall({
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

export async function failClaim(
	claim: ClaimContext,
	outcome: Extract<TerminalStoreOutcome, { status: 'failure' }>,
	save: (context: ClaimContext, outcome: TerminalStoreOutcome) => Promise<void>,
): Promise<Result<{ status: 'terminal' }, ChildOutcomeError>> {
	const saved = await claim.scope.transaction(() => save(claim, outcome), true)
	return saved.ok ? { ok: true, value: { status: 'terminal' } } : saved
}

export async function getChildOutcome(
	store: Store,
	claim: ClaimContext,
	key: string,
	inspectHistory: (rounds: Round[]) => { latest: Round | undefined },
): Promise<Result<ChildOutcome, ChildOutcomeError>> {
	const child = await claim.scope.transaction(async () => {
		const current = await store.getCallWithRounds(claim.call.id)
		if (!current || current.call.settled)
			throw new ClaimAuthorityError('child outcome read: Call is missing or settled')
		const { latest } = inspectHistory(current.rounds)
		if (
			!latest?.claimed ||
			latest.order !== claim.roundOrder ||
			latest.claimed.token !== claim.token ||
			(await store.isDue(latest.claimed.heartbeat.expires))
		)
			throw new ClaimAuthorityError('child outcome read: claim is not live and current')
		return store.getChildCall(claim.call.id, key)
	})
	if (!child.ok) return child
	if (!child.value)
		return { ok: false, error: { type: 'not-found', target: { type: 'child', parent: claim.call.id, key } } }
	return { ok: true, value: child.value.settled?.outcome ?? { status: 'pending' } }
}
