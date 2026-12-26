import type { TypeAuthoring } from '@gorchestra/schema'
import { Type } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { errMessage } from '../shared/arguments.js'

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
		expect(string.validate(2)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['is not a string'] }] },
		})
	})
}
