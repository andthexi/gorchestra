import type { RuleAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Rule } from '@gorchestra/schema'

import { errMessage } from '../../__arguments.js'

export const greaterThanOrEqualRule = Rule.from<
	(threshold: number, err?: string) => ReturnType<RuleAuthoring<number, [threshold: number, err?: string], false>>
>({
	label: 'Greater than or equal',
	async: false,
	arguments: [Argument.number({ label: 'Threshold' }), errMessage],
	guarantee: Guarantee.none(),
	compile: (threshold: number, err?: string) => (value, ctx) =>
		typeof value === 'number' && Number.isFinite(value) && value >= threshold
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [err ?? `must be greater than or equal to ${threshold}`] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const gte = greaterThanOrEqualRule.use('gte')

	it('accepts the threshold and greater numbers', () => {
		expect(gte(3).validate(3)).toEqual({ valid: true, value: 3 })
		expect(gte(3).validate(4)).toEqual({ valid: true, value: 4 })
		expect(gte(3, 'below minimum').validate(2)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['below minimum'] }] },
		})
	})
}
