import { expect, it } from 'vitest'

import { createEngineTestFixture } from '../../testing/engine-test-fixture.js'

it('serializes claim checkpoints and drains its timer when the committed claim closes', async () => {
	const fixture = await createEngineTestFixture()
	const acquired = await fixture.harness.acquireOldest()
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real Store claim')

	const { call, roundOrder, token, scope } = acquired.value
	const prepared = await scope.transaction(() =>
		fixture.store.saveCallPrepared(call.id, roundOrder, token, { input: null }),
	)
	expect(prepared).toEqual({ ok: true, value: undefined })
	expect((await fixture.store.getCall(call.id))?.prepared).toMatchObject({ input: null })
	expect(await scope.close()).toBeUndefined()
	expect(await scope.heartbeat()).toEqual({ ok: false, error: { type: 'claim-lost' } })
})
