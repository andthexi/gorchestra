import { expect, it } from 'vitest'

import { createEngineTestFixture } from '../../testing/engine-test-fixture.js'
import { consumeAttempt } from './index.js'
import type { ConsumerState } from './index.js'

it('consumes one committed claim, settles its real Node, and publishes after settlement', async () => {
	const fixture = await createEngineTestFixture()
	let publications = 0
	const execution = fixture.harness.runInitialRoot
	expect(
		await consumeAttempt(createConsumerState(), fixture.harness.enterClaimedWork, execution, () => {
			publications += 1
			return Promise.resolve()
		}),
	).toBe(true)
	expect((await fixture.store.getCall(fixture.callId))?.settled?.outcome).toEqual({
		status: 'success',
		value: 'done',
	})
	expect(publications).toBe(1)
})

it('publishes the completed attempt once and leaves the next empty scan quiet', async () => {
	const fixture = await createEngineTestFixture()
	let publications = 0
	const attempt = () =>
		consumeAttempt(createConsumerState(), fixture.harness.enterClaimedWork, fixture.harness.runInitialRoot, () => {
			publications += 1
			return Promise.resolve()
		})

	expect(await attempt()).toBe(true)
	expect(await attempt()).toBe(false)
	expect(publications).toBe(1)
})

function createConsumerState(): ConsumerState {
	return {
		stopping: false,
		wakeGeneration: 0,
		wake: undefined,
		timer: undefined,
		waiting: false,
		stop: () => {},
		attempt: undefined,
	}
}
