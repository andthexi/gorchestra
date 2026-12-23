import { Type } from '@gorchestra/schema'
import type { ValidationResult } from '@gorchestra/schema'

export const numberType = Type.primitive({
	label: 'Number',
	validate: (value: number): ValidationResult =>
		typeof value === 'number' && Number.isFinite(value) ? true : 'Must be a finite number',
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('accepts finite numbers and rejects non-numbers and infinities', () => {
		const number = numberType.compile('number')()
		expect(number.validate(4)).toEqual({ valid: true, value: 4 })
		expect(number.validate(Infinity)).toMatchObject({ valid: false })
		expect(number.validate('4')).toMatchObject({ valid: false })
	})
}
