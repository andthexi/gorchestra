import type { TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import type { LiteralValue } from './__arguments.js'
import { errMessage, literalValues } from './__arguments.js'

export const inType = Type.from<
	<const Values extends readonly LiteralValue[]>(
		values: Values,
		err?: string,
	) => ReturnType<TypeAuthoring<Values[number], [values: Values, err?: string], false, Record<never, never>>>
>({
	label: 'In',
	async: false,
	arguments: [literalValues, errMessage],
	guarantee: Guarantee.none(),
	compile:
		<const Values extends readonly LiteralValue[]>(values: Values, err = 'is not an allowed value') =>
		(value, ctx) =>
			values.some((expected) => value === expected)
				? ctx.valid(value as Values[number])
				: ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const create = inType.use('in')

	it('accepts heterogeneous members without coercion', () => {
		const schema = create([2, 'hello', true, null])
		for (const value of [2, 'hello', true, null]) expect(schema.validate(value)).toEqual({ valid: true, value })
		expect(create([0]).validate(-0)).toEqual({ valid: true, value: -0 })
	})

	it('rejects nonmembers without coercion and respects error messages', () => {
		const schema = create([2, 'hello', true, null])
		for (const value of [0, false, '2', 'missing', undefined, {}])
			expect(schema.validate(value)).toMatchObject({ valid: false })
		expect(create(['yes'], 'Expected yes').validate('no')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['Expected yes'] }] },
		})
		expect(create([1], '').validate(2)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: [''] }] },
		})
	})

	it('rejects every value for an empty member list', () => {
		const empty = create([])
		for (const value of [undefined, null, 0, true, 'hello'])
			expect(empty.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not an allowed value'] }] },
			})
	})
}
