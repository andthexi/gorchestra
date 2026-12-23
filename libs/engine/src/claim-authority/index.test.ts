import { expect, it } from 'vitest'

import { ClaimAuthorityError } from './index.js'

it('uses instanceof identity for claim-authority refusals', () => {
	const refusal = new ClaimAuthorityError('claim expired')
	expect(refusal).toBeInstanceOf(ClaimAuthorityError)
	expect(refusal.name).toBe('ClaimAuthorityError')
	expect(refusal.message).toBe('Store refused protected write: claim expired')

	class SpecializedClaimAuthorityError extends ClaimAuthorityError {}
	expect(new SpecializedClaimAuthorityError('specialized refusal')).toBeInstanceOf(ClaimAuthorityError)

	const nameSpoof = new Error('backend rejected a request')
	nameSpoof.name = 'ClaimAuthorityError'
	expect(nameSpoof).not.toBeInstanceOf(ClaimAuthorityError)

	const prototypeForged = new Error('backend rejected a request')
	Object.setPrototypeOf(prototypeForged, ClaimAuthorityError.prototype)
	expect(prototypeForged).toBeInstanceOf(ClaimAuthorityError)
})
