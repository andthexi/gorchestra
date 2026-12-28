import type { TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import { errMessage } from '../__arguments'
import { hasLengthRule } from '../__rules/has-length'
import { maximumLengthRule } from '../__rules/maximum-length'
import { minimumLengthRule } from '../__rules/minimum-length'

const rules = { min: minimumLengthRule, max: maximumLengthRule, has: hasLengthRule }

export const stringType = Type.from<TypeAuthoring<string, [err?: string], false, typeof rules>>({
	label: 'String',
	async: false,
	arguments: [errMessage],
	guarantee: Guarantee.none(),
	rules,
	compile:
		(err = 'is not a string') =>
		(value, ctx) =>
			typeof value === 'string' ? ctx.valid(value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	const use = stringType.use('string')

	it('validates strings and exposes length rules', () => {
		const string = use()
		expect(string.validate('long')).toEqual({ valid: true, value: 'long' })
		expect(string.validate(2)).toMatchObject({ valid: false })
		expect(string.max(4).validate('long')).toEqual({ valid: true, value: 'long' })
		expect(string.has(4).validate('long')).toEqual({ valid: true, value: 'long' })
	})
}
