import { expect, it } from 'vitest'

import { ClaimAuthorityError } from './index.js'

it('recognizes only an error carrying the private claim-authority brand', () => {
	const refusal = new ClaimAuthorityError('claim expired')
	expect(ClaimAuthorityError.is(refusal)).toBe(true)

	const collision = new Error('backend rejected a request')
	collision.name = 'ClaimAuthorityError'
	expect(ClaimAuthorityError.is(collision)).toBe(false)
	Object.setPrototypeOf(collision, ClaimAuthorityError.prototype)
	expect(ClaimAuthorityError.is(collision)).toBe(false)
	expect(ClaimAuthorityError.is(null)).toBe(false)
	expect(ClaimAuthorityError.is('ClaimAuthorityError')).toBe(false)
})
