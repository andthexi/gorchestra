import type { RuleAuthoring } from '@gorchestra/schema'
import { Guarantee, Rule } from '@gorchestra/schema'

export const nonEmptyRule = Rule.from<
	<Value extends Record<string, unknown>>() => ReturnType<RuleAuthoring<Value, [], false>>
>({
	label: 'Non-empty record',
	async: false,
	arguments: [],
	guarantee: Guarantee.none(),
	compile: () => (value, ctx) => {
		if (value === null || typeof value !== 'object' || Array.isArray(value))
			return ctx.invalid([{ path: [], messages: ['is not a record'] }])
		return Object.keys(value).length > 0
			? ctx.valid(value as Record<string, unknown>)
			: ctx.invalid([{ path: [], messages: ['must not be empty'] }])
	},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const nonEmpty = nonEmptyRule.use('nonEmpty')()

	it('accepts an own enumerable entry without changing the record', () => {
		for (const value of [
			{ entry: 1 },
			{ entry: undefined },
			{ '': undefined },
			Object.assign(Object.create(null) as object, { entry: 1 }),
		]) {
			const result = nonEmpty.validate(value)
			if (!result.valid) throw new Error('Expected non-empty record')
			expect(result.value).toBe(value)
		}
	})

	it('rejects records without own enumerable string entries', () => {
		for (const value of [
			{},
			{ [Symbol('entry')]: 1 },
			Object.create({ inherited: 1 }),
			Object.defineProperty({}, 'entry', { value: 1 }),
		])
			expect(nonEmpty.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['must not be empty'] }] },
			})
	})

	it('rejects non-record values rather than treating array indexes as record entries', () => {
		for (const value of [undefined, null, false, 1, 'entry', [], [1]])
			expect(nonEmpty.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not a record'] }] },
			})
	})
}
