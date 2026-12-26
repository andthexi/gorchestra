import type { SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Type } from '@gorchestra/schema'

import type { LiteralValue } from './__arguments.js'
import { errMessage, literalValue } from './__arguments.js'

export const isType = Type.from<
	<const Value extends LiteralValue>(
		expected: Value,
		err?: string,
	) => ReturnType<TypeAuthoring<Value, [expected: Value, err?: string], false, Record<never, never>>>
>({
	label: 'Is',
	arguments: [literalValue, errMessage],
	async: false,
	compile:
		<const Value extends LiteralValue>(expected: Value, err = 'is not the expected value') =>
		(value, ctx) =>
			value === expected ? ctx.valid(value as Value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const create = isType.use('is')

	it('preserves exact primitive literal types and synchronous rule-free validation', () => {
		const number = create(2)
		const text = create('hello')
		const truth = create(true)
		const empty = create(null)
		expectTypeOf<SchemaValue<typeof number>>().toEqualTypeOf<2>()
		expectTypeOf<SchemaValue<typeof text>>().toEqualTypeOf<'hello'>()
		expectTypeOf<SchemaValue<typeof truth>>().toEqualTypeOf<true>()
		expectTypeOf<SchemaValue<typeof empty>>().toEqualTypeOf<null>()
		expectTypeOf<typeof number.async>().toEqualTypeOf<false>()
		expect(isType.rules).toEqual({})
		expect(number.validate(2)).toEqual({ valid: true, value: 2 })
		expect(text.assert('hello')).toBe('hello')
		expect(truth.assert(true)).toBe(true)
		expect(empty.assert(null)).toBeNull()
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
		const zero = create(0).assert(-0)
		expect(Object.is(zero, -0)).toBe(true)
		expect(create(-0).assert(0)).toBe(0)
	})

	it('refuses invalid bound constants before returning a Schema', async () => {
		const { ValidationError } = await import('@gorchestra/schema')
		for (const value of [Infinity, -Infinity, NaN]) expect(() => create(value)).toThrow(ValidationError)
		expect(() => create(undefined as unknown as LiteralValue)).toThrow(ValidationError)
	})
}
