import { AsyncResource } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { Store } from '../../types/index.js'
import { InMemoryStore } from './index.js'

type RawOutcome = Parameters<Store['saveRoundExecuted']>[3]
type SettledOutcome = Parameters<Store['saveRoundSettled']>[3]
type TerminalOutcome = Extract<SettledOutcome, { status: 'success' | 'error' | 'failure' }>

const node = { source: 'source', package: 'package', node: 'node', version: '1.0.0' } as const

function deferred<Value = void>() {
	let resolve!: (value: Value) => void
	let reject!: (reason?: unknown) => void
	const promise = new Promise<Value>((complete, fail) => {
		resolve = complete
		reject = fail
	})
	return { promise, resolve, reject }
}

async function createRoot(store: InMemoryStore, input?: number): Promise<string> {
	return store.tx(() => store.createCall(input === undefined ? { node, tree: [] } : { node, input, tree: [] }))
}

describe('InMemoryStore transactions and reads', () => {
	it('atomically creates a root Call and queued Round 0 with one Store timestamp', async () => {
		const store = new InMemoryStore()
		const id = await createRoot(store, 3)
		const snapshot = await store.getCallWithRounds(id)

		expect(snapshot).not.toBeNull()
		expect(snapshot?.call).toMatchObject({ id, tree: [], admitted: { node, input: 3 } })
		expect(snapshot?.call.admitted.at).toBeInstanceOf(Date)
		expect(snapshot?.rounds).toHaveLength(1)
		expect(snapshot?.rounds[0]).toMatchObject({ callId: id, order: 0 })
		expect(snapshot?.rounds[0]?.queued.at).toBe(snapshot?.call.admitted.at)
	})

	it('rolls back after an awaited rejection and hides staged writes from outside readers', async () => {
		const store = new InMemoryStore()
		const staged = deferred<string>()
		const continueTransaction = deferred()
		const outsideContext = new AsyncResource('Store read context')
		const transaction = store.tx(async () => {
			const id = await store.createCall({ node, tree: [] })
			staged.resolve(id)
			await continueTransaction.promise
			throw new Error('rollback')
		})
		const id = await staged.promise
		let readFinished = false
		const externalRead = outsideContext
			.runInAsyncScope(() => store.getCallWithRounds(id))
			.then((result) => {
				readFinished = true
				return result
			})
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(readFinished).toBe(false)
		continueTransaction.resolve()
		await expect(transaction).rejects.toThrow('rollback')
		expect(await externalRead).toBeNull()
		expect(await store.getCallWithRounds(id)).toBeNull()
	})

	it('commits an error-shaped result and exposes its own staged writes', async () => {
		const store = new InMemoryStore()
		let id = ''
		const result = await store.tx(async () => {
			id = await store.createCall({ node, tree: [] })
			expect((await store.getCallWithRounds(id))?.rounds).toHaveLength(1)
			return { ok: false as const, error: { type: 'storage' as const } }
		})

		expect(result).toEqual({ ok: false, error: { type: 'storage' } })
		expect(await store.getCallWithRounds(id)).not.toBeNull()
	})

	it('races real claim transactions and commits only the winning claim evidence', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		try {
			const id = await createRoot(store)
			const before = await store.getCallWithRounds(id)
			now = 5_000

			const winnerToken = randomUUID()
			const contenderToken = randomUUID()
			const claimStaged = deferred()
			const releaseWinner = deferred()
			let outsideRead: ReturnType<InMemoryStore['getCallWithRounds']> | undefined
			const contenderEntered = { value: false }
			let contender: Promise<boolean> | undefined
			const outsideContext = new AsyncResource('Claim observer')
			const winner = store
				.tx(async () => {
					const claimed = await store.saveRoundClaimed(id, 0, winnerToken, 750)
					expect(claimed).toBe(true)
					const staged = await store.getCallWithRounds(id)
					expect(staged?.rounds[0]?.claimed).toMatchObject({
						at: new Date(5_000),
						token: winnerToken,
						heartbeat: { at: new Date(5_000), expires: new Date(5_750) },
					})
					claimStaged.resolve()
					await releaseWinner.promise
					return claimed
				})
				.catch((error: unknown) => {
					claimStaged.reject(error)
					throw error
				})
			try {
				await claimStaged.promise

				contender = store.tx(async () => {
					contenderEntered.value = true
					const claimed = await store.saveRoundClaimed(id, 0, contenderToken, 750)
					const own = await store.getCallWithRounds(id)
					expect(own?.rounds[0]?.claimed?.token).toBe(winnerToken)
					return claimed
				})
				expect(contenderEntered.value).toBe(false)

				outsideRead = outsideContext.runInAsyncScope(() => store.getCallWithRounds(id))
				expect(await Promise.race([outsideRead.then(() => 'visible'), Promise.resolve('blocked')])).toBe(
					'blocked',
				)
				releaseWinner.resolve()

				const [winnerClaimed, contenderClaimed] = await Promise.all([winner, contender])
				const after = await outsideRead
				expect(contenderEntered.value).toBe(true)
				expect([winnerClaimed, contenderClaimed].filter(Boolean)).toHaveLength(1)
				expect(winnerClaimed).toBe(true)
				expect(contenderClaimed).toBe(false)
				expect(after?.call).toEqual(before?.call)
				expect(after?.rounds).toHaveLength(1)
				expect(after?.rounds[0]?.claimed).toMatchObject({
					at: new Date(5_000),
					token: winnerToken,
					heartbeat: { at: new Date(5_000), expires: new Date(5_750) },
				})
				expect(after?.rounds[0]?.queued.at).toEqual(before?.rounds[0]?.queued.at)
				expect(after?.rounds[0]?.settled).toBeUndefined()
			} finally {
				releaseWinner.resolve()
				await Promise.allSettled([
					winner,
					...(contender ? [contender] : []),
					...(outsideRead ? [outsideRead] : []),
				])
			}
		} finally {
			Date.now = originalNow
		}
	})

	it('rolls back a staged claim on an escaping exception but commits it with an error-shaped result', async () => {
		const store = new InMemoryStore()
		const rolledBackId = await createRoot(store)
		const rollbackToken = randomUUID()
		await expect(
			store.tx(async () => {
				expect(await store.saveRoundClaimed(rolledBackId, 0, rollbackToken, 100)).toBe(true)
				expect((await store.getCallWithRounds(rolledBackId))?.rounds[0]?.claimed?.token).toBe(rollbackToken)
				throw new Error('rollback staged claim')
			}),
		).rejects.toThrow('rollback staged claim')
		const rolledBack = await store.getCallWithRounds(rolledBackId)
		expect(rolledBack?.rounds[0]?.claimed).toBeUndefined()
		expect(rolledBack?.rounds[0]?.queued.at).toBe(rolledBack?.call.admitted.at)

		const committedId = await createRoot(store)
		const errorResultToken = randomUUID()
		const result = await store.tx(async () => {
			expect(await store.saveRoundClaimed(committedId, 0, errorResultToken, 100)).toBe(true)
			return { ok: false as const, error: { type: 'storage' as const } }
		})
		expect(result).toEqual({ ok: false, error: { type: 'storage' } })
		expect((await store.getCallWithRounds(committedId))?.rounds[0]?.claimed?.token).toBe(errorResultToken)
	})

	it('returns false for missing and superseded Rounds and never replaces an existing claim', async () => {
		const store = new InMemoryStore()
		const id = await createRoot(store)
		await store.tx(() => store.createRound(id, 1))
		const before = await store.getCallWithRounds(id)

		await expect(store.tx(() => store.saveRoundClaimed('missing-call', 0, randomUUID(), 100))).resolves.toBe(false)
		await expect(store.tx(() => store.saveRoundClaimed(id, 0, randomUUID(), 100))).resolves.toBe(false)
		const latestToken = randomUUID()
		expect(await store.tx(() => store.saveRoundClaimed(id, 1, latestToken, 100))).toBe(true)
		await expect(store.tx(() => store.saveRoundClaimed(id, 1, randomUUID(), 100))).resolves.toBe(false)

		const after = await store.getCallWithRounds(id)
		expect(after?.rounds.map(({ order }) => order)).toEqual([0, 1])
		expect(after?.rounds[0]?.queued.at).toEqual(before?.rounds[0]?.queued.at)
		expect(after?.rounds[1]?.queued.at).toEqual(before?.rounds[1]?.queued.at)
		expect(after?.rounds[0]?.claimed).toBeUndefined()
		expect(after?.rounds[1]?.claimed?.token).toBe(latestToken)
		expect(after?.rounds[1]?.claimed?.heartbeat.at).toBeInstanceOf(Date)
		expect(after?.rounds[1]?.claimed?.heartbeat.expires).toBeInstanceOf(Date)
	})

	it('serializes overlapping transactions and commits before each returns', async () => {
		const store = new InMemoryStore()
		const firstEntered = deferred()
		const releaseFirst = deferred()
		let firstId = ''
		let secondId = ''
		const first = store.tx(async () => {
			firstId = await store.createCall({ node, tree: [] })
			firstEntered.resolve()
			await releaseFirst.promise
		})
		await firstEntered.promise

		let secondEntered = false
		const second = store.tx(async () => {
			secondEntered = true
			secondId = await store.createCall({ node, tree: [] })
		})
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(secondEntered).toBe(false)
		releaseFirst.resolve()
		await first
		await second
		expect(secondEntered).toBe(true)
		expect((await store.getCallWithRounds(firstId))?.rounds).toHaveLength(1)
		expect((await store.getCallWithRounds(secondId))?.rounds).toHaveLength(1)
	})

	it('keeps different Store transaction contexts isolated across awaits', async () => {
		const store = new InMemoryStore()
		const staged = deferred<string>()
		const release = deferred()
		const outsideContext = new AsyncResource('Store read context')
		const transaction = store.tx(async () => {
			const id = await store.createCall({ node, tree: [] })
			staged.resolve(id)
			await release.promise
			expect((await store.getCall(id))?.id).toBe(id)
		})
		const id = await staged.promise
		const externalRead = outsideContext.runInAsyncScope(() => store.getCall(id))
		expect(await Promise.race([externalRead, Promise.resolve('blocked')])).toBe('blocked')
		release.resolve()
		await transaction
		expect((await externalRead)?.id).toBe(id)
	})

	it('appends rounds in order, retains immutable queue age, and selects the oldest queued latest Round', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		try {
			const olderId = await createRoot(store)
			const otherContext = new AsyncResource('Queue reader')
			expect(await otherContext.runInAsyncScope(() => store.getQueuedRound())).toEqual({
				callId: olderId,
				order: 0,
			})
			now = 2_000
			const newerId = await createRoot(store)
			const olderRoot = await store.getCallWithRounds(olderId)
			now = 3_000
			await store.tx(() => store.createRound(olderId, 1))
			const olderWithRound = await store.getCallWithRounds(olderId)
			expect(olderWithRound?.rounds.map(({ order }) => order)).toEqual([0, 1])
			expect(olderWithRound?.rounds[0]?.queued.at).toBe(olderRoot?.rounds[0]?.queued.at)
			expect(olderWithRound?.rounds[1]?.queued.at.getTime()).toBe(3_000)
			expect(await store.getQueuedRound()).toEqual({ callId: newerId, order: 0 })
			await store.tx(() => store.createRound(newerId, 1))
			expect(await store.getQueuedRound()).toEqual({ callId: olderId, order: 1 })
		} finally {
			Date.now = originalNow
		}
	})

	it('finds direct children across parent Rounds without filtering the provenance Round', async () => {
		const store = new InMemoryStore()
		const parentId = await createRoot(store)
		const childA = await store.tx(() => store.createCall({ node, tree: [{ id: parentId, from: 0, key: 'first' }] }))
		const childB = await store.tx(() =>
			store.createCall({ node, tree: [{ id: parentId, from: 7, key: 'second' }] }),
		)
		const grandchild = await store.tx(() =>
			store.createCall({
				node,
				tree: [
					{ id: parentId, from: 0, key: 'first' },
					{ id: childA, from: 2, key: 'nested' },
				],
			}),
		)

		expect((await store.getChildCall(parentId, 'second'))?.id).toBe(childB)
		expect(await store.getChildCall(parentId, 'missing')).toBeNull()
		expect((await store.getChildCalls(parentId)).map(({ id }) => id).sort()).toEqual([childA, childB].sort())
		expect((await store.getChildCalls(childA)).map(({ id }) => id)).toEqual([grandchild])
	})

	it('reads due time after acquiring the guard and includes equality', async () => {
		const store = new InMemoryStore()
		const entered = deferred()
		const release = deferred()
		const originalNow = Date.now
		let now = 10
		Date.now = () => now
		try {
			const transaction = store.tx(async () => {
				entered.resolve()
				await release.promise
			})
			await entered.promise
			const ownContext = new AsyncResource('Due reader')
			const due = ownContext.runInAsyncScope(() => store.isDue(new Date(20)))
			await new Promise((resolve) => setTimeout(resolve, 0))
			expect(await Promise.race([due, Promise.resolve(false)])).toBe(false)
			now = 20
			release.resolve()
			await transaction
			expect(await due).toBe(true)
			expect(await store.isDue(new Date(21))).toBe(false)
		} finally {
			Date.now = originalNow
		}
	})

	it('renews a live claim from authoritative time without changing claim identity or queue age', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		try {
			const id = await createRoot(store)
			now = 1_100
			const newerId = await createRoot(store)
			now = 1_200
			const token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 1_000))).toBe(true)
			const before = await store.getCallWithRounds(id)
			now = 1_700
			await store.tx(() => store.saveRoundHeartbeat(id, 0, token, 800))
			const after = await store.getCallWithRounds(id)

			expect(after?.rounds[0]?.claimed).toMatchObject({
				at: new Date(1_200),
				token,
				heartbeat: { at: new Date(1_700), expires: new Date(2_500) },
			})
			expect(after?.rounds[0]?.queued.at).toEqual(before?.rounds[0]?.queued.at)
			expect(after?.rounds[0]?.order).toBe(0)
			expect(await store.getQueuedRound()).toEqual({ callId: newerId, order: 0 })
		} finally {
			Date.now = originalNow
		}
	})

	it('refuses renewal for wrong, missing, superseded and settled claims without mutation', async () => {
		const store = new InMemoryStore()
		const id = await createRoot(store)
		const token = randomUUID()
		expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 60_000))).toBe(true)
		const beforeWrongToken = await store.getCallWithRounds(id)
		await expect(store.tx(() => store.saveRoundHeartbeat(id, 0, randomUUID(), 1_000))).rejects.toThrow(
			'Store refused protected write:',
		)
		expect(await store.getCallWithRounds(id)).toEqual(beforeWrongToken)

		await expect(store.tx(() => store.saveRoundHeartbeat('missing-call', 0, token, 1_000))).rejects.toThrow(
			'Store refused protected write:',
		)
		expect(await store.getCallWithRounds(id)).toEqual(beforeWrongToken)
		await expect(store.tx(() => store.saveRoundHeartbeat(id, 99, token, 1_000))).rejects.toThrow(
			'Store refused protected write:',
		)
		expect(await store.getCallWithRounds(id)).toEqual(beforeWrongToken)

		await store.tx(() => store.createRound(id, 1))
		const beforeSuperseded = await store.getCallWithRounds(id)
		await expect(store.tx(() => store.saveRoundHeartbeat(id, 0, token, 1_000))).rejects.toThrow(
			'Store refused protected write:',
		)
		expect(await store.getCallWithRounds(id)).toEqual(beforeSuperseded)
		expect((await store.getCallWithRounds(id))?.rounds[1]?.claimed).toBeUndefined()

		const settledId = await createRoot(store)
		const settledToken = randomUUID()
		expect(await store.tx(() => store.saveRoundClaimed(settledId, 0, settledToken, 60_000))).toBe(true)
		await store.tx(async () => {
			await store.saveCallPrepared(settledId, 0, settledToken, {})
			await store.saveRoundSettled(settledId, 0, settledToken, {
				status: 'pause',
				continuation: null,
				pause: { type: 'wait' },
			})
		})
		const beforeSettled = await store.getCallWithRounds(settledId)
		await expect(store.tx(() => store.saveRoundHeartbeat(settledId, 0, settledToken, 1_000))).rejects.toThrow(
			'Store refused protected write:',
		)
		await expect(
			store.tx(() => store.saveCallSettled(settledId, 0, settledToken, { status: 'success', value: null })),
		).rejects.toThrow('Store refused protected write:')
		expect(await store.getCallWithRounds(settledId)).toEqual(beforeSettled)
	})

	it('samples renewal time after it acquires the Store guard', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		const entered = deferred<void>()
		const release = deferred()
		let renewalEntered = false
		let transaction: Promise<void> | undefined
		let renewal: Promise<void> | undefined
		try {
			const id = await createRoot(store)
			const token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 1_000))).toBe(true)
			transaction = store.tx(async () => {
				entered.resolve()
				await release.promise
			})
			await entered.promise
			renewal = store.tx(async () => {
				renewalEntered = true
				await store.saveRoundHeartbeat(id, 0, token, 1_500)
			})
			expect(renewalEntered).toBe(false)
			now = 1_400
			release.resolve()
			await Promise.all([transaction, renewal])
			const after = await store.getCallWithRounds(id)
			expect(after?.rounds[0]?.claimed).toMatchObject({
				at: new Date(1_000),
				token,
				heartbeat: { at: new Date(1_400), expires: new Date(2_900) },
			})
		} finally {
			release.resolve()
			await Promise.allSettled([...(transaction ? [transaction] : []), ...(renewal ? [renewal] : [])])
			Date.now = originalNow
		}
	})

	it('does not renew an expired claim and does not overwrite its persisted ownership', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		try {
			const id = await createRoot(store)
			const token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 100))).toBe(true)
			const before = await store.getCallWithRounds(id)
			now = 1_100
			await expect(store.tx(() => store.saveRoundHeartbeat(id, 0, token, 10_000))).rejects.toThrow(
				'Store refused protected write: claim has expired',
			)
			expect(await store.getCallWithRounds(id)).toEqual(before)
			await expect(store.tx(() => store.saveRoundClaimed(id, 0, randomUUID(), 10_000))).resolves.toBe(false)
			expect(await store.getCallWithRounds(id)).toEqual(before)
		} finally {
			Date.now = originalNow
		}
	})

	it('rolls back prepared and executed checkpoints plus creates when a live claim expires before commit', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		const outsideContext = new AsyncResource('Expired checkpoint observer')
		const staged = deferred<{ id: string; stagedRound: Awaited<ReturnType<InMemoryStore['getCallWithRounds']>> }>()
		const release = deferred()
		let stagedCallId = ''
		let externalRead: ReturnType<InMemoryStore['getCallWithRounds']> | undefined
		let externalCreateRead: ReturnType<InMemoryStore['getCallWithRounds']> | undefined
		let externalFinished = false
		let transaction: Promise<void> | undefined
		try {
			const id = await createRoot(store)
			now = 2_000
			const token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 100))).toBe(true)
			const claimed = await store.getCallWithRounds(id)
			const before = claimed?.rounds[0]

			transaction = store
				.tx(async () => {
					await store.saveCallPrepared(id, 0, token, { input: null })
					const rawOutcome: RawOutcome = { status: 'success', value: { raw: true } }
					await store.saveRoundExecuted(id, 0, token, rawOutcome)
					stagedCallId = await store.createCall({ node, tree: [] })
					staged.resolve({ id: stagedCallId, stagedRound: await store.getCallWithRounds(id) })
					await release.promise
				})
				.catch((error: unknown) => {
					staged.reject(error)
					throw error
				})
			const stagedState = await staged.promise
			expect(stagedState.stagedRound?.call.prepared).toEqual({ at: new Date(2_000), input: null })
			expect(
				stagedState.stagedRound?.rounds[0] && 'executed' in stagedState.stagedRound.rounds[0]
					? stagedState.stagedRound.rounds[0].executed
					: undefined,
			).toEqual({ at: new Date(2_000), outcome: { status: 'success', value: { raw: true } } })
			expect(stagedState.stagedRound?.rounds[0]?.settled).toBeUndefined()
			externalRead = outsideContext
				.runInAsyncScope(() => store.getCallWithRounds(id))
				.then((value) => {
					externalFinished = true
					return value
				})
			expect(externalFinished).toBe(false)
			externalCreateRead = outsideContext.runInAsyncScope(() => store.getCallWithRounds(stagedCallId))
			expect(await Promise.race([externalCreateRead.then(() => true), Promise.resolve(false)])).toBe(false)

			now = 2_101
			release.resolve()
			await expect(transaction).rejects.toThrow(
				'Store refused protected write: claim expired before transaction commit',
			)
			const after = await externalRead
			expect(await externalCreateRead).toBeNull()
			expect(await store.getCallWithRounds(stagedCallId)).toBeNull()
			expect(after?.call.prepared).toBeUndefined()
			expect(
				after?.rounds[0] && 'executed' in after.rounds[0] ? after.rounds[0].executed : undefined,
			).toBeUndefined()
			expect(after?.rounds[0]?.settled).toBeUndefined()
			expect(after?.rounds[0]?.claimed).toEqual(before?.claimed)
			expect(after?.rounds[0]?.queued.at).toEqual(before?.queued.at)
			expect(after?.rounds[0]?.order).toBe(before?.order)
		} finally {
			release.resolve()
			await Promise.allSettled([
				...(transaction ? [transaction] : []),
				...(externalRead ? [externalRead] : []),
				...(externalCreateRead ? [externalCreateRead] : []),
			])
			outsideContext.emitDestroy()
			Date.now = originalNow
		}
	})

	it('allows a matching terminal pair, but rolls it back when its claim expires at final validation', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		const staged = deferred<{ id: string; snapshot: Awaited<ReturnType<InMemoryStore['getCallWithRounds']>> }>()
		const release = deferred()
		let stagedCallId = ''
		let externalCreateRead: ReturnType<InMemoryStore['getCallWithRounds']> | undefined
		let expiredExternalRead: ReturnType<InMemoryStore['getCallWithRounds']> | undefined
		let expiredTransaction: Promise<void> | undefined
		try {
			const committedId = await createRoot(store)
			const committedToken = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(committedId, 0, committedToken, 10_000))).toBe(true)
			const outcome: TerminalOutcome = { status: 'success', value: { result: 7 } }
			await store.tx(async () => {
				await store.saveCallPrepared(committedId, 0, committedToken, {})
				await store.saveRoundExecuted(committedId, 0, committedToken, outcome)
				await store.saveRoundSettled(committedId, 0, committedToken, outcome)
				now = 1_001
				await store.saveCallSettled(committedId, 0, committedToken, outcome)
			})
			const committed = await store.getCallWithRounds(committedId)
			expect(committed?.rounds[0]?.settled?.outcome).toEqual(outcome)
			expect(committed?.call.settled?.outcome).toEqual(outcome)
			expect(committed?.rounds[0]?.queued.at).toEqual(new Date(1_000))
			expect(committed?.rounds[0]?.claimed).toMatchObject({ at: new Date(1_000), token: committedToken })
			expect(
				committed?.rounds[0] && 'executed' in committed.rounds[0] ? committed.rounds[0].executed.at : undefined,
			).toEqual(new Date(1_000))
			expect(committed?.call.prepared).toEqual({ at: new Date(1_000) })
			expect(committed?.rounds[0]?.settled?.at).toEqual(new Date(1_000))
			expect(committed?.call.settled?.at).toEqual(new Date(1_001))
			await expect(
				store.tx(() => store.saveRoundHeartbeat(committedId, 0, committedToken, 10_000)),
			).rejects.toThrow('Store refused protected write:')

			const id = await createRoot(store)
			const token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 100))).toBe(true)
			const beforeExpired = await store.getCallWithRounds(id)
			const failure: TerminalOutcome = { status: 'failure', error: { code: 'interrupted' } }
			expiredTransaction = store
				.tx(async () => {
					await store.saveRoundSettled(id, 0, token, failure)
					await store.saveCallSettled(id, 0, token, failure)
					stagedCallId = await store.createCall({ node, tree: [] })
					staged.resolve({ id: stagedCallId, snapshot: await store.getCallWithRounds(id) })
					await release.promise
				})
				.catch((error: unknown) => {
					staged.reject(error)
					throw error
				})
			const stagedState = await staged.promise
			expect(stagedState.snapshot?.rounds[0]?.settled?.outcome).toEqual(failure)
			expect(stagedState.snapshot?.call.settled?.outcome).toEqual(failure)
			expect(stagedState.snapshot?.call.prepared).toBeUndefined()
			externalCreateRead = store.getCallWithRounds(stagedCallId)
			expect(await Promise.race([externalCreateRead.then(() => true), Promise.resolve(false)])).toBe(false)
			expiredExternalRead = store.getCallWithRounds(id)
			expect(await Promise.race([expiredExternalRead.then(() => true), Promise.resolve(false)])).toBe(false)
			now = 1_101
			release.resolve()
			await expect(expiredTransaction).rejects.toThrow(
				'Store refused protected write: claim expired before transaction commit',
			)
			const after = await expiredExternalRead
			expect(await externalCreateRead).toBeNull()
			expect(after?.rounds[0]?.settled).toBeUndefined()
			expect(after?.call.settled).toBeUndefined()
			expect(after?.rounds[0]?.claimed).toEqual(beforeExpired?.rounds[0]?.claimed)
			expect(after?.rounds[0]?.queued.at).toEqual(beforeExpired?.rounds[0]?.queued.at)
			expect(after?.rounds[0]?.order).toBe(beforeExpired?.rounds[0]?.order)
			expect(await store.getCallWithRounds(stagedCallId)).toBeNull()
		} finally {
			release.resolve()
			await Promise.allSettled([
				...(expiredTransaction ? [expiredTransaction] : []),
				...(externalCreateRead ? [externalCreateRead] : []),
				...(expiredExternalRead ? [expiredExternalRead] : []),
			])
			Date.now = originalNow
		}
	})

	it('does not let a heartbeat queued behind expired protected work revive the old claim', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		const staged = deferred<void>()
		const release = deferred()
		const renewalEntered = deferred<void>()
		let renewalCallbackEntered = false
		let first: Promise<void> | undefined
		let renewal: Promise<void> | undefined
		let id = ''
		let token = ''
		try {
			id = await createRoot(store)
			token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 100))).toBe(true)
			const before = await store.getCallWithRounds(id)
			first = store
				.tx(async () => {
					await store.saveCallPrepared(id, 0, token, {})
					staged.resolve()
					await release.promise
				})
				.catch((error: unknown) => {
					staged.reject(error)
					throw error
				})
			await staged.promise
			renewal = store.tx(async () => {
				renewalCallbackEntered = true
				renewalEntered.resolve()
				await store.saveRoundHeartbeat(id, 0, token, 10_000)
			})
			expect(renewalCallbackEntered).toBe(false)
			now = 1_101
			release.resolve()
			const [firstResult, renewalResult] = await Promise.allSettled([first, renewal])
			expect(firstResult.status).toBe('rejected')
			expect(firstResult.status === 'rejected' ? String(firstResult.reason) : '').toContain(
				'Store refused protected write: claim expired before transaction commit',
			)
			expect(renewalResult.status).toBe('rejected')
			expect(renewalResult.status === 'rejected' ? String(renewalResult.reason) : '').toContain(
				'Store refused protected write: claim has expired',
			)
			await renewalEntered.promise
			const after = await store.getCallWithRounds(id)
			expect(after?.call.prepared).toBeUndefined()
			expect(after?.rounds[0]?.claimed).toEqual(before?.rounds[0]?.claimed)
			expect(after?.rounds[0]?.queued.at).toEqual(before?.rounds[0]?.queued.at)
			expect(await store.getQueuedRound()).toBeNull()
			await expect(
				store.tx(async () => {
					await store.createCall({ node, tree: [] })
				}),
			).resolves.toBeUndefined()
		} finally {
			release.resolve()
			await Promise.allSettled([...(first ? [first] : []), ...(renewal ? [renewal] : [])])
			Date.now = originalNow
		}
	})

	it('keeps raw and settled checkpoints distinct and permits claimed recovery failure without preparation', async () => {
		const store = new InMemoryStore()
		const id = await createRoot(store)
		const token = randomUUID()
		expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 60_000))).toBe(true)
		const rawOutcome: RawOutcome = { status: 'success', value: { raw: 'evidence' } }
		const settledOutcome: SettledOutcome = {
			status: 'pause',
			continuation: null,
			pause: { type: 'wait' },
		}
		await store.tx(async () => {
			await store.saveCallPrepared(id, 0, token, {})
			await store.saveRoundExecuted(id, 0, token, rawOutcome)
		})
		const executed = await store.getCallWithRounds(id)
		expect(
			executed?.rounds[0] && 'executed' in executed.rounds[0] ? executed.rounds[0].executed.outcome : undefined,
		).toEqual(rawOutcome)
		expect(executed?.rounds[0]?.settled).toBeUndefined()
		await store.tx(() => store.saveRoundSettled(id, 0, token, settledOutcome))
		const settled = await store.getCallWithRounds(id)
		expect(
			settled?.rounds[0] && 'executed' in settled.rounds[0] ? settled.rounds[0].executed.outcome : undefined,
		).toEqual(rawOutcome)
		expect(settled?.rounds[0]?.settled?.outcome).toEqual(settledOutcome)
		expect(settled?.call.settled).toBeUndefined()

		const recoveryId = await createRoot(store)
		const recoveryToken = randomUUID()
		expect(await store.tx(() => store.saveRoundClaimed(recoveryId, 0, recoveryToken, 60_000))).toBe(true)
		const failure: SettledOutcome = { status: 'failure', error: { code: 'interrupted' } }
		await store.tx(async () => {
			await store.saveRoundSettled(recoveryId, 0, recoveryToken, failure)
			await store.saveCallSettled(recoveryId, 0, recoveryToken, failure)
		})
		const recovery = await store.getCallWithRounds(recoveryId)
		expect(recovery?.rounds[0]?.settled?.outcome).toEqual(failure)
		expect(recovery?.rounds[0]?.settled?.at).toBeInstanceOf(Date)
		expect(recovery?.rounds[0]?.claimed?.token).toBe(recoveryToken)
		expect(
			recovery?.rounds[0] && 'executed' in recovery.rounds[0] ? recovery.rounds[0].executed : undefined,
		).toBeUndefined()
		expect(recovery?.call.settled?.outcome).toEqual(failure)
	})

	it('registers repeated schedule identities once with pause settlement and retains prior execution evidence', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		try {
			const id = await createRoot(store)
			const token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 60_000))).toBe(true)
			const rawOutcome: RawOutcome = { status: 'success', value: { completed: true } }
			await store.tx(async () => {
				await store.saveCallPrepared(id, 0, token, {})
				await store.saveRoundExecuted(id, 0, token, rawOutcome)
			})
			const prior = await store.getCallWithRounds(id)
			const executed = prior?.rounds[0]
			expect(executed && 'executed' in executed ? executed.executed : undefined).toEqual({
				at: new Date(1_000),
				outcome: rawOutcome,
			})
			now = 2_000
			await store.tx(() => store.createRound(id, 1))
			const replacementToken = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 1, replacementToken, 60_000))).toBe(true)

			const staged = deferred<void>()
			const release = deferred()
			const observer = new AsyncResource('Wakeup intent observer')
			let transaction: Promise<void> | undefined
			let externalSnapshot: ReturnType<InMemoryStore['getCallWithRounds']> | undefined
			let externalWakeups: ReturnType<InMemoryStore['getWakeupIntents']> | undefined
			try {
				transaction = store
					.tx(async () => {
						await store.saveRoundSettled(id, 1, replacementToken, {
							status: 'pause',
							continuation: { next: 'later' },
							pause: { type: 'schedule', duration: 5_000 },
						})
						await store.scheduleWakeup(id, 1)
						await store.scheduleWakeup(id, 1)
						staged.resolve()
						expect(await store.getWakeupIntents()).toEqual([{ callId: id, roundOrder: 1 }])
						expect((await store.getCallWithRounds(id))?.call.settled).toBeUndefined()
						await release.promise
					})
					.catch((error: unknown) => {
						staged.reject(error)
						throw error
					})
				await staged.promise
				externalSnapshot = observer.runInAsyncScope(() => store.getCallWithRounds(id))
				externalWakeups = observer.runInAsyncScope(() => store.getWakeupIntents())
				expect(await Promise.race([externalSnapshot.then(() => 'visible'), Promise.resolve('blocked')])).toBe(
					'blocked',
				)
				expect(await Promise.race([externalWakeups.then(() => 'visible'), Promise.resolve('blocked')])).toBe(
					'blocked',
				)
				release.resolve()
				await transaction
				const after = await externalSnapshot
				expect(await externalWakeups).toEqual([{ callId: id, roundOrder: 1 }])
				expect(after?.call.settled).toBeUndefined()
				expect(after?.rounds.map(({ order }) => order)).toEqual([0, 1])
				expect(after?.rounds[0]?.settled).toBeUndefined()
				expect(after?.rounds[1]?.settled).toMatchObject({
					at: new Date(2_000),
					outcome: {
						status: 'pause',
						continuation: { next: 'later' },
						pause: { type: 'schedule', duration: 5_000 },
					},
				})
				expect(
					after?.rounds[0] && 'executed' in after.rounds[0] ? after.rounds[0].executed : undefined,
				).toEqual({ at: new Date(1_000), outcome: rawOutcome })
				expect(
					after?.rounds[1] && 'executed' in after.rounds[1] ? after.rounds[1].executed : undefined,
				).toBeUndefined()
				expect(await store.getQueuedRound()).toBeNull()
				expect(await store.getClaimedRounds()).toEqual([])
			} finally {
				release.resolve()
				await Promise.allSettled([
					...(transaction ? [transaction] : []),
					...(externalSnapshot ? [externalSnapshot] : []),
					...(externalWakeups ? [externalWakeups] : []),
				])
				observer.emitDestroy()
			}
		} finally {
			Date.now = originalNow
		}
	})

	it('rolls back schedule settlement and wakeup intent when its callback throws', async () => {
		const store = new InMemoryStore()
		const id = await createRoot(store)
		const token = randomUUID()
		expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 60_000))).toBe(true)
		await store.tx(() => store.saveCallPrepared(id, 0, token, {}))
		await store.tx(() => store.saveRoundExecuted(id, 0, token, { status: 'success', value: null }))
		await expect(
			store.tx(async () => {
				await store.saveRoundSettled(id, 0, token, {
					status: 'pause',
					continuation: null,
					pause: { type: 'schedule', duration: 1_000 },
				})
				await store.scheduleWakeup(id, 0)
				throw new Error('rollback schedule intent')
			}),
		).rejects.toThrow('rollback schedule intent')
		expect(await store.getWakeupIntents()).toEqual([])
		expect((await store.getCallWithRounds(id))?.rounds[0]?.settled).toBeUndefined()
	})

	it('rolls back schedule settlement and wakeup intent when the claim expires before commit', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		const observer = new AsyncResource('Wakeup intent rollback observer')
		const staged = deferred<void>()
		const release = deferred()
		let transaction: Promise<void> | undefined
		let outsideSnapshot: ReturnType<InMemoryStore['getCallWithRounds']> | undefined
		let outsideWakeups: ReturnType<InMemoryStore['getWakeupIntents']> | undefined
		let id = ''
		let token = ''
		let before: Awaited<ReturnType<InMemoryStore['getCallWithRounds']>>
		try {
			id = await createRoot(store)
			token = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(id, 0, token, 100))).toBe(true)
			await store.tx(() => store.saveCallPrepared(id, 0, token, {}))
			before = await store.getCallWithRounds(id)
			transaction = store
				.tx(async () => {
					await store.saveRoundSettled(id, 0, token, {
						status: 'pause',
						continuation: null,
						pause: { type: 'schedule', duration: 1_000 },
					})
					await store.scheduleWakeup(id, 0)
					staged.resolve()
					await release.promise
				})
				.catch((error: unknown) => {
					staged.reject(error)
					throw error
				})
			await staged.promise
			outsideSnapshot = observer.runInAsyncScope(() => store.getCallWithRounds(id))
			outsideWakeups = observer.runInAsyncScope(() => store.getWakeupIntents())
			expect(await Promise.race([outsideSnapshot.then(() => true), Promise.resolve(false)])).toBe(false)
			expect(await Promise.race([outsideWakeups.then(() => true), Promise.resolve(false)])).toBe(false)
			now = 1_101
			release.resolve()
			await expect(transaction).rejects.toThrow(
				'Store refused protected write: claim expired before transaction commit',
			)
			const after = await outsideSnapshot
			expect(await outsideWakeups).toEqual([])
			expect(after?.rounds[0]?.settled).toBeUndefined()
			expect(after?.rounds[0]?.claimed).toEqual(before?.rounds[0]?.claimed)
			expect(await store.getQueuedRound()).toBeNull()
			expect(await store.getClaimedRounds()).toEqual([{ callId: id, order: 0 }])
		} finally {
			release.resolve()
			await Promise.allSettled([
				...(transaction ? [transaction] : []),
				...(outsideSnapshot ? [outsideSnapshot] : []),
				...(outsideWakeups ? [outsideWakeups] : []),
			])
			observer.emitDestroy()
			Date.now = originalNow
		}
	})

	it('discovers only latest eligible claimed rounds and preserves FIFO and direct-child history', async () => {
		const store = new InMemoryStore()
		const originalNow = Date.now
		let now = 1_000
		Date.now = () => now
		try {
			const liveId = await createRoot(store)
			const liveToken = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(liveId, 0, liveToken, 500))).toBe(true)
			const olderId = await createRoot(store)
			const newerId = await createRoot(store)
			expect(await store.getQueuedRound()).toEqual({ callId: olderId, order: 0 })
			expect(await store.getClaimedRounds()).toEqual([])

			const childId = await store.tx(() =>
				store.createCall({ node, tree: [{ id: olderId, from: 0, key: 'child' }] }),
			)
			const terminalToken = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(newerId, 0, terminalToken, 5_000))).toBe(true)
			await store.tx(() => store.saveCallPrepared(newerId, 0, terminalToken, {}))
			expect(await store.getClaimedRounds()).toEqual([])
			expect(await store.getQueuedRound()).toEqual({ callId: olderId, order: 0 })
			await store.tx(async () => {
				await store.saveRoundExecuted(newerId, 0, terminalToken, { status: 'success', value: null })
				const outcome: TerminalOutcome = { status: 'success', value: { done: true } }
				await store.saveRoundSettled(newerId, 0, terminalToken, outcome)
				await store.saveCallSettled(newerId, 0, terminalToken, outcome)
			})
			expect(await store.getClaimedRounds()).toEqual([])
			expect(await store.getCallWithRounds(newerId)).toMatchObject({
				call: { settled: { outcome: { status: 'success' } } },
			})
			expect(await store.getChildCall(olderId, 'child')).toMatchObject({ id: childId })
			expect((await store.getChildCalls(olderId)).map(({ id }) => id)).toEqual([childId])
			expect(await store.getQueuedRound()).toEqual({ callId: olderId, order: 0 })

			now = 1_100
			const settledPauseId = await createRoot(store)
			const pauseToken = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(settledPauseId, 0, pauseToken, 60_000))).toBe(true)
			await store.tx(async () => {
				await store.saveCallPrepared(settledPauseId, 0, pauseToken, {})
				await store.saveRoundSettled(settledPauseId, 0, pauseToken, {
					status: 'pause',
					continuation: null,
					pause: { type: 'wait' },
				})
			})
			expect(await store.getClaimedRounds()).toEqual([])

			const supersededId = await createRoot(store)
			const supersededToken = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(supersededId, 0, supersededToken, 500))).toBe(true)
			await store.tx(() => store.createRound(supersededId, 1))
			expect(await store.getClaimedRounds()).toEqual([])
			expect(await store.getCallWithRounds(supersededId)).toMatchObject({ rounds: [{ order: 0 }, { order: 1 }] })
			expect(await store.getQueuedRound()).toEqual({ callId: olderId, order: 0 })
			expect(await store.getChildCall(olderId, 'missing')).toBeNull()

			now = 1_500
			const dueId = await createRoot(store)
			const dueToken = randomUUID()
			expect(await store.tx(() => store.saveRoundClaimed(dueId, 0, dueToken, 100))).toBe(true)
			now = 1_600
			expect(await store.getClaimedRounds()).toEqual([
				{ callId: liveId, order: 0 },
				{ callId: dueId, order: 0 },
			])
		} finally {
			Date.now = originalNow
		}
	})
})
