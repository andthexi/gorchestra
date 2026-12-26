import type { TypeAuthoring } from '@gorchestra/schema'
import { Type } from '@gorchestra/schema'

import { errMessage } from '../__arguments'
import { minimumLength } from '../__rules/minimum-length'

type Rules = { min: typeof minimumLength }

export const stringType = Type.from<TypeAuthoring<string, [err?: string], false, Rules>>({
	label: 'String',
	arguments: [errMessage],
	async: false,
	rules: { min: minimumLength },
	compile:
		(err = 'is not a string') =>
		(value, ctx) =>
			typeof value === 'string' ? ctx.valid(value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	const use = stringType.use('string')

	it('validates strings rule', () => {
		const string = use()
		expect(string.validate('long')).toEqual({ valid: true, value: 'long' })
		expect(string.validate(2)).toMatchObject({ valid: false })
	})
}
