import type { RuleAuthoring } from '@gorchestra/schema'
import { Guarantee, Rule } from '@gorchestra/schema'

import { errMessage } from '../../__arguments.js'

export const integerRule = Rule.from<(err?: string) => ReturnType<RuleAuthoring<number, [err?: string], false>>>({
	guarantee: Guarantee.none(),
	label: 'Integer',
	arguments: [errMessage],
	async: false,
	compile: (err?: string) => (value, ctx) =>
		typeof value === 'number' && Number.isInteger(value)
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [err ?? 'must be an integer'] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const int = integerRule.use('int')

	it('accepts finite integer-valued numbers', () => {
		for (const value of [-4, -0, 0, 4, 1e20, 1e21]) expect(int().validate(value)).toEqual({ valid: true, value })
		expect(int().validate(1.5)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must be an integer'] }] },
		})
	})

	it('supports a custom message', () => {
		expect(int('whole number required').validate(1.5)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['whole number required'] }] },
		})
	})
}
