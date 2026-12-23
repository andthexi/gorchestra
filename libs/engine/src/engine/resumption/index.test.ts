import { expect, it, vi } from 'vitest'

import { createEngineTestFixture } from '../../testing/engine-test-fixture.js'
import { appendEligibleSuccessor } from './append-eligible-successor.js'

it('appends an eligible existing pause and publishes only after the successor commits', async () => {
	const fixture = await createEngineTestFixture()
	const acquired = await fixture.harness.acquireOldest()
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real Store claim')
	const { scope, call, roundOrder, token } = acquired.value
	try {
		await scope.transaction(async () => {
			await fixture.store.saveCallPrepared(call.id, roundOrder, token, {})
			await fixture.store.saveRoundExecuted(call.id, roundOrder, token, { status: 'success', value: null })
			await fixture.store.saveRoundSettled(call.id, roundOrder, token, {
				status: 'pause',
				continuation: null,
				pause: { type: 'wait' },
			})
		})
		let publications = 0
		expect(
			await fixture.harness.resume(call.id, roundOrder, () => {
				publications += 1
				return Promise.resolve()
			}),
		).toEqual({ ok: true, value: true })
		expect((await fixture.store.getCallWithRounds(call.id))?.rounds.map(({ order }) => order)).toEqual([0, 1])
		expect(publications).toBe(1)
	} finally {
		await scope.close()
	}
})

it('waits for terminal children before appending a paused parent successor', async () => {
	const fixture = await createEngineTestFixture()
	const acquired = await fixture.harness.acquireOldest()
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real Store claim')
	const { scope, call, roundOrder, token } = acquired.value
	try {
		await scope.transaction(async () => {
			await fixture.store.saveCallPrepared(call.id, roundOrder, token, {})
			await fixture.store.saveRoundExecuted(call.id, roundOrder, token, { status: 'success', value: null })
			await fixture.store.saveRoundSettled(call.id, roundOrder, token, {
				status: 'pause',
				continuation: null,
				pause: {
					type: 'call',
					children: { child: { node: { source: 'catalog', package: 'pkg', node: 'entry' } } },
				},
			})
		})
		await fixture.store.tx(() =>
			fixture.store.createCall({
				node: call.admitted.node,
				tree: [{ id: call.id, from: roundOrder, key: 'child' }],
			}),
		)
		const snapshot = await fixture.store.getCallWithRounds(call.id)
		if (!snapshot) throw new Error('Expected persisted parent history')
		const appended = await fixture.store.tx(() => appendEligibleSuccessor(fixture.store, snapshot, roundOrder))
		expect(appended).toBe(false)
		expect((await fixture.store.getCallWithRounds(call.id))?.rounds).toHaveLength(1)
	} finally {
		await scope.close()
	}
})

it('appends the parent successor with terminal child settlement in the same transaction', async () => {
	const fixture = await createEngineTestFixture()
	const parent = await fixture.harness.acquireOldest()
	if (!parent.ok || parent.value.status !== 'acquired') throw new Error('Expected parent claim')
	const { call, roundOrder, token, scope } = parent.value
	try {
		await scope.transaction(async () => {
			await fixture.store.saveCallPrepared(call.id, roundOrder, token, {})
			await fixture.store.saveRoundExecuted(call.id, roundOrder, token, { status: 'success', value: null })
			await fixture.store.saveRoundSettled(call.id, roundOrder, token, {
				status: 'pause',
				continuation: null,
				pause: {
					type: 'call',
					children: { child: { node: { source: 'catalog', package: 'pkg', node: 'entry' } } },
				},
			})
		})
		const childId = await fixture.store.tx(() =>
			fixture.store.createCall({
				node: call.admitted.node,
				tree: [{ id: call.id, from: roundOrder, key: 'child' }],
			}),
		)
		const child = await fixture.harness.acquireOldest()
		if (!child.ok || child.value.status !== 'acquired' || child.value.call.id !== childId)
			throw new Error('Expected child claim')
		const claimedChild = child.value
		const childScope = claimedChild.scope
		try {
			await childScope.transaction(async () => {
				await fixture.store.saveCallPrepared(childId, 0, claimedChild.token, {})
				await fixture.store.saveRoundExecuted(childId, 0, claimedChild.token, {
					status: 'success',
					value: 'child-result',
				})
				const terminal = { status: 'success' as const, value: 'child-result' }
				await fixture.store.saveRoundSettled(childId, 0, claimedChild.token, terminal)
				await fixture.store.saveCallSettled(childId, 0, claimedChild.token, terminal)
				const snapshot = await fixture.store.getCallWithRounds(call.id)
				if (!snapshot) throw new Error('Expected persisted parent history')
				expect(await appendEligibleSuccessor(fixture.store, snapshot, roundOrder)).toBe(true)
			})
		} finally {
			await childScope.close()
		}
		const parentHistory = await fixture.store.getCallWithRounds(call.id)
		expect(parentHistory?.rounds.map(({ order }) => order)).toEqual([0, 1])
	} finally {
		await scope.close()
	}
})

it('does not make a schedule successor eligible before the saved execution deadline', async () => {
	const fixture = await createEngineTestFixture()
	const acquired = await fixture.harness.acquireOldest()
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real Store claim')
	const { scope, call, roundOrder, token } = acquired.value
	const now = Date.now()
	const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
	try {
		await scope.transaction(async () => {
			await fixture.store.saveCallPrepared(call.id, roundOrder, token, {})
			await fixture.store.saveRoundExecuted(call.id, roundOrder, token, { status: 'success', value: null })
			await fixture.store.saveRoundSettled(call.id, roundOrder, token, {
				status: 'pause',
				continuation: null,
				pause: { type: 'schedule', duration: 500 },
			})
			await fixture.store.scheduleWakeup(call.id, roundOrder)
		})
		const snapshot = await fixture.store.getCallWithRounds(call.id)
		if (!snapshot) throw new Error('Expected persisted scheduled pause')
		clock.mockReturnValue(now + 499)
		expect(await fixture.store.tx(() => appendEligibleSuccessor(fixture.store, snapshot, roundOrder))).toBe(false)
		clock.mockReturnValue(now + 500)
		expect(await fixture.store.tx(() => appendEligibleSuccessor(fixture.store, snapshot, roundOrder))).toBe(true)
	} finally {
		clock.mockRestore()
		await scope.close()
	}
})
