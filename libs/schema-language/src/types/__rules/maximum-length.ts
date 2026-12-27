import type { RuleAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Rule } from '@gorchestra/schema'

import { lengthyType } from '../../utils/arrays'
import { errMessage } from '../__arguments'

export const maximumLengthRule = Rule.from<
	<Value extends string | readonly unknown[]>(
		maximum: number,
		err?: string,
	) => ReturnType<RuleAuthoring<Value, [maximum: number, err?: string], false>>
>({
	label: 'Maximum length',
	async: false,
	arguments: [Argument.number({ label: 'Maximum' }), errMessage],
	guarantee: Guarantee.none(),
	compile: (maximum: number, err?: string) => (value, ctx) => {
		if (typeof value !== 'string' && !Array.isArray(value))
			return ctx.invalid([{ path: [], messages: ['must be a string or an array'] }])
		return value.length <= maximum
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [err ?? `must contain ${maximum} or fewer ${lengthyType(value)}s`] }])
	},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('accepts strings and lists at or below the maximum length', () => {
		const max = maximumLengthRule.use('max')
		expect(max(3).validate('abc')).toEqual({ valid: true, value: 'abc' })
		expect(max(2).validate(['one', 'two'])).toEqual({ valid: true, value: ['one', 'two'] })
		expect(max(0).validate('')).toEqual({ valid: true, value: '' })
	})

	it('rejects strings and lists above the maximum with default or custom messages', () => {
		const max = maximumLengthRule.use('max')
		expect(max(2).validate('abc')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must contain 2 or fewer characters'] }] },
		})
		expect(max(1, 'too many items').validate(['one', 'two'])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['too many items'] }] },
		})
	})
}
