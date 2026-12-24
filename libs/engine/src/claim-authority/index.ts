export class ClaimAuthorityError extends Error {
	constructor(reason: string) {
		super(`Store refused protected write: ${reason}`)
		this.name = 'ClaimAuthorityError'
	}
}
