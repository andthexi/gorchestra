import { expect, it } from 'vitest'

import { InMemoryStore } from '../../testing/in-memory-store/index.js'
import { admit } from './index.js'

it('resolves before committing pinned Call admission and preserves absent input', async () => {
	const store = new InMemoryStore()
	const pinned = { source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' }
	let published = 0
	const resolver = {
		resolve: () => Promise.resolve({ status: 'success' as const, reference: pinned }),
	}
	const result = await admit(store, resolver as never, () => Promise.resolve(void (published += 1)), {
		node: { source: 'catalog', package: 'pkg', node: 'entry' },
	})
	expect(result.ok).toBe(true)
	if (!result.ok) throw new Error('Expected admission')
	expect((await store.getCallWithRounds(result.value.id))?.call.admitted).toMatchObject({ node: pinned })
	expect((await store.getCallWithRounds(result.value.id))?.call.admitted).not.toHaveProperty('input')
	expect(published).toBe(1)
})
