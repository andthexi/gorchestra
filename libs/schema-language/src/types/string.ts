import { Type } from '@gorchestra/schema'
import type { ValidationResult } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'

export const stringType = Type.primitive({
	label: 'String',
	rules: { min: minimumLength },
	validate: (value: string): ValidationResult => (typeof value === 'string' ? true : 'Must be a string'),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates strings and applies its minimum-length rule', () => {
		expect(stringType.compile('string')().validate('long')).toMatchObject({ valid: true, value: 'long' })
		expect(stringType.compile('string')().min(2).validate('x')).toMatchObject({
			valid: false,
			errors: [{ path: [], messages: ['Too short'] }],
		})
	})
}
