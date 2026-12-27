import type { RuleAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Rule } from '@gorchestra/schema'

import { lengthyType } from '../../utils/arrays'
import { errMessage } from '../__arguments'

export const hasLengthRule = Rule.from<
	<Value extends string | readonly unknown[]>(
		length: number,
		err?: string,
	) => ReturnType<RuleAuthoring<Value, [length: number, err?: string], false>>
>({
	label: 'Has length',
	async: false,
	arguments: [Argument.number({ label: 'Length' }), errMessage],
	guarantee: Guarantee.none(),
	compile: (length: number, err?: string) => (value, ctx) => {
		if (typeof value !== 'string' && !Array.isArray(value))
			return ctx.invalid([{ path: [], messages: ['must be a string or an array'] }])
		return value.length === length
			? ctx.valid(value)
			: ctx.invalid([
					{
						path: [],
						messages: [
							err ?? `must contain exactly ${length} ${lengthyType(value)}${length === 1 ? '' : 's'}`,
						],
					},
				])
	},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('accepts strings and lists with the exact length', () => {
		const has = hasLengthRule.use('has')
		expect(has(3).validate('abc')).toEqual({ valid: true, value: 'abc' })
		expect(has(2).validate(['one', 'two'])).toEqual({ valid: true, value: ['one', 'two'] })
		expect(has(0).validate([])).toEqual({ valid: true, value: [] })
	})

	it('rejects shorter or longer values with default or custom messages', () => {
		const has = hasLengthRule.use('has')
		expect(has(2).validate('a')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must contain exactly 2 characters'] }] },
		})
		expect(has(1).validate('')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must contain exactly 1 character'] }] },
		})
		expect(has(2).validate(['one'])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must contain exactly 2 items'] }] },
		})
		expect(has(1, 'wrong length').validate(['one', 'two'])).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['wrong length'] }] },
		})
	})
}
