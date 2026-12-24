import { Node } from '@gorchestra/nodes'
import { s } from '@gorchestra/schema-language'
import { expect, it } from 'vitest'

import { createEngineTestFixture } from '../../testing/engine-test-fixture.js'

it('runs a real prepared Node and persists its raw execution before settlement', async () => {
	let effects = 0
	const node = Node.from({
		output: s.string(),
		run: () => {
			effects += 1
			return { status: 'success', value: 'executed' }
		},
	})
	const fixture = await createEngineTestFixture(node)
	const result = await fixture.harness.enterClaimedWork(fixture.harness.runInitialRoot)

	expect(result).toMatchObject({
		ok: true,
		value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
	})
	expect(effects).toBe(1)
	const snapshot = await fixture.store.getCallWithRounds(fixture.callId)
	expect(snapshot?.call.prepared).toBeDefined()
	expect(snapshot?.rounds[0]?.executed?.outcome).toEqual({ status: 'success', value: 'executed' })
	expect(snapshot?.call.settled?.outcome).toEqual(snapshot?.rounds[0]?.settled?.outcome)
})
