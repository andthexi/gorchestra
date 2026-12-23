import { expect, it } from 'vitest'

import { StoreRefusalError } from '@gorchestra/engine'

it('recognizes actual Store refusals without trusting names or copied prototypes', () => {
	const refusal = new StoreRefusalError('claim expired')
	refusal.name = 'BackendError'
	expect(StoreRefusalError.is(refusal)).toBe(true)

	const failure = new Error('backend failure')
	failure.name = 'StoreRefusalError'
	expect(StoreRefusalError.is(failure)).toBe(false)
	Object.setPrototypeOf(failure, StoreRefusalError.prototype)
	expect(StoreRefusalError.is(failure)).toBe(false)
	expect(StoreRefusalError.is(null)).toBe(false)
	expect(StoreRefusalError.is('StoreRefusalError')).toBe(false)
})
