import type { RuleAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Rule } from '@gorchestra/schema'

import { errMessage } from '../../__arguments.js'

export const lessThanRule = Rule.from<
	(threshold: number, err?: string) => ReturnType<RuleAuthoring<number, [threshold: number, err?: string], false>>
>({
	label: 'Less than',
	async: false,
	arguments: [Argument.number({ label: 'Threshold' }), errMessage],
	guarantee: Guarantee.none(),
	compile: (threshold: number, err?: string) => (value, ctx) =>
		typeof value === 'number' && Number.isFinite(value) && value < threshold
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [err ?? `must be less than ${threshold}`] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const lt = lessThanRule.use('lt')

	it('requires a number less than the threshold', () => {
		expect(lt(3).validate(2)).toEqual({ valid: true, value: 2 })
		expect(lt(3).validate(3)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must be less than 3'] }] },
		})
		expect(lt(3, 'too large').validate(4)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['too large'] }] },
		})
	})
}
