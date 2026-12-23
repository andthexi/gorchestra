export class ClaimAuthorityError extends Error {
	#authority = true

	constructor(reason: string) {
		super(`Store refused protected write: ${reason}`)
		this.name = 'ClaimAuthorityError'
	}

	static is(error: unknown): error is ClaimAuthorityError {
		return typeof error === 'object' && error !== null && #authority in error
	}
}
