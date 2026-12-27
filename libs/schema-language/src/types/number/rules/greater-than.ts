import type { RuleAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Rule } from '@gorchestra/schema'

import { errMessage } from '../../__arguments.js'

export const greaterThanRule = Rule.from<
	(threshold: number, err?: string) => ReturnType<RuleAuthoring<number, [threshold: number, err?: string], false>>
>({
	label: 'Greater than',
	async: false,
	arguments: [Argument.number({ label: 'Threshold' }), errMessage],
	guarantee: Guarantee.none(),
	compile: (threshold: number, err?: string) => (value, ctx) =>
		typeof value === 'number' && Number.isFinite(value) && value > threshold
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [err ?? `must be greater than ${threshold}`] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const gt = greaterThanRule.use('gt')

	it('requires a number greater than the threshold', () => {
		expect(gt(3).validate(4)).toEqual({ valid: true, value: 4 })
		expect(gt(3).validate(3)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must be greater than 3'] }] },
		})
		expect(gt(3, 'too small').validate(2)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['too small'] }] },
		})
	})
}
