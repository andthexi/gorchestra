import type { RuleAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Rule } from '@gorchestra/schema'

import { errMessage } from '../../__arguments.js'

export const lessThanOrEqualRule = Rule.from<
	(threshold: number, err?: string) => ReturnType<RuleAuthoring<number, [threshold: number, err?: string], false>>
>({
	label: 'Less than or equal',
	async: false,
	arguments: [Argument.number({ label: 'Threshold' }), errMessage],
	guarantee: Guarantee.none(),
	compile: (threshold: number, err?: string) => (value, ctx) =>
		typeof value === 'number' && Number.isFinite(value) && value <= threshold
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [err ?? `must be less than or equal to ${threshold}`] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const lte = lessThanOrEqualRule.use('lte')

	it('accepts the threshold and lower numbers', () => {
		expect(lte(3).validate(3)).toEqual({ valid: true, value: 3 })
		expect(lte(3).validate(2)).toEqual({ valid: true, value: 2 })
		expect(lte(3, 'above maximum').validate(4)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['above maximum'] }] },
		})
	})
}
