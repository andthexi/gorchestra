import { expect, it, vi } from 'vitest'

import { createEngineTestFixture } from '../../testing/engine-test-fixture.js'
import { inspectHistory } from './index.js'

it('inspects retained claim history and adds a replacement only after expiry', async () => {
	const fixture = await createEngineTestFixture()
	const acquired = await fixture.harness.acquireOldest()
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real Store claim')
	await acquired.value.scope.close()
	const before = await fixture.store.getCallWithRounds(fixture.callId)
	if (!before) throw new Error('Expected persisted claim history')
	expect(inspectHistory(before.rounds).latest?.order).toBe(0)

	const now = Date.now()
	const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 120_000)
	try {
		await fixture.harness.reconcile()
	} finally {
		clock.mockRestore()
	}
	expect((await fixture.store.getCallWithRounds(fixture.callId))?.rounds.map(({ order }) => order)).toEqual([0, 1])
})
