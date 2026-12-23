import { expect, it } from 'vitest'

import { createEngineTestFixture } from '../../testing/engine-test-fixture.js'

it('settles terminal child execution into matching Round and Call records', async () => {
	const fixture = await createEngineTestFixture()
	const result = await fixture.harness.enterClaimedWork(fixture.harness.runInitialRoot)

	expect(result.ok).toBe(true)
	const snapshot = await fixture.store.getCallWithRounds(fixture.callId)
	expect(snapshot?.rounds[0]?.settled?.outcome).toEqual({ status: 'success', value: 'done' })
	expect(snapshot?.call.settled?.outcome).toEqual(snapshot?.rounds[0]?.settled?.outcome)
})

it('fails a child-outcome read when the addressed Call is missing', async () => {
	const fixture = await createEngineTestFixture()
	const acquired = await fixture.harness.acquireOldest()
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real Store claim')
	try {
		expect(await fixture.harness.getChildOutcome(acquired.value, 'missing')).toEqual({
			ok: false,
			error: { type: 'not-found', target: { type: 'child', parent: fixture.callId, key: 'missing' } },
		})
	} finally {
		await acquired.value.scope.close()
	}
})
