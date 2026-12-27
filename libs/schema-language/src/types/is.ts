import type { TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import type { LiteralValue } from './__arguments.js'
import { errMessage, literalValue } from './__arguments.js'

export const isType = Type.from<
	<const Value extends LiteralValue>(
		expected: Value,
		err?: string,
	) => ReturnType<TypeAuthoring<Value, [expected: Value, err?: string], false, Record<never, never>>>
>({
	label: 'Is',
	async: false,
	guarantee: Guarantee.none(),
	arguments: [literalValue, errMessage],
	compile:
		<const Value extends LiteralValue>(expected: Value, err = 'is not the expected value') =>
		(value, ctx) =>
			value === expected ? ctx.valid(value as Value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const create = isType.use('is')

	it('accepts matching primitive constants', () => {
		const number = create(2)
		const text = create('hello')
		const truth = create(true)
		const empty = create(null)
		expect(number.validate(2)).toEqual({ valid: true, value: 2 })
		expect(text.validate('hello')).toEqual({ valid: true, value: 'hello' })
		expect(truth.validate(true)).toEqual({ valid: true, value: true })
		expect(empty.validate(null)).toEqual({ valid: true, value: null })
	})

	it('compares without coercion, retains matching input values, and uses custom messages', () => {
		expect(create(2).validate('2')).toMatchObject({ valid: false })
		expect(create('hello').validate('HELLO')).toMatchObject({ valid: false })
		expect(create(true).validate(1)).toMatchObject({ valid: false })
		expect(create(null).validate(undefined)).toMatchObject({ valid: false })
		expect(create('hello', 'Expected hello').validate('other')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['Expected hello'] }] },
		})
		expect(create(2, '').validate(3)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: [''] }] },
		})
		expect(create(0).validate(-0)).toEqual({ valid: true, value: -0 })
		expect(create(-0).validate(0)).toEqual({ valid: true, value: 0 })
	})
}
