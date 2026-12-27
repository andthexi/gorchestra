import type { RuleAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Rule } from '@gorchestra/schema'

import { lengthyType } from '../../utils/arrays'
import { errMessage } from '../__arguments'

export const minimumLengthRule = Rule.from<
	<Value extends string | readonly unknown[]>(
		min: number,
		err?: string,
	) => ReturnType<RuleAuthoring<Value, [min: number, err?: string], false>>
>({
	label: 'Minimum length',
	async: false,
	arguments: [Argument.number({ label: 'Minimum' }), errMessage],
	guarantee: Guarantee.none(),
	compile: (min: number, err?: string) => (value, ctx) => {
		if (typeof value !== 'string' && !Array.isArray(value))
			return ctx.invalid([{ path: [], messages: ['must be a string or an array'] }])
		return value.length >= min
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [err ?? `must contain ${min} or more ${lengthyType(value)}s`] }])
	},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates string and list lengths with optional custom messages', () => {
		const min = minimumLengthRule.use('min')
		expect(min(3).validate('text')).toEqual({ valid: true, value: 'text' })
		expect(min(2).validate('x')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must contain 2 or more characters'] }] },
		})
		expect(min(1, 'needs one item').validate([])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['needs one item'] }] },
		})
	})
}
