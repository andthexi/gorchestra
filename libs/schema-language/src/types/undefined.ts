import type { SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import { errMessage } from './__arguments.js'

export const undefinedType = Type.from<TypeAuthoring<undefined, [err?: string], false, Record<never, never>>>({
	label: 'Undefined',
	async: false,
	arguments: [errMessage],
	guarantee: Guarantee.none(),
	compile:
		(err = 'is not undefined') =>
		(value, ctx) =>
			value === undefined ? ctx.valid(value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const use = undefinedType.use('undefined')

	it('accepts undefined through synchronous and asynchronous entry points', async () => {
		const schema = use()
		expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<undefined>()
		expectTypeOf(schema.async).toEqualTypeOf<false>()
		expect(schema.validate(undefined)).toEqual({ valid: true, value: undefined })
		expect(schema.assert(undefined)).toBeUndefined()
		expect(await schema.validateAsync(undefined)).toEqual({ valid: true, value: undefined })
		expect(await schema.assertAsync(undefined)).toBeUndefined()
	})

	it('rejects non-undefined values without coercion or unwrapping', () => {
		const schema = use()
		for (const value of [
			null,
			false,
			true,
			0,
			NaN,
			Infinity,
			0n,
			'',
			'undefined',
			[],
			{},
			Symbol('undefined'),
			() => undefined,
			Promise.resolve(undefined),
		]) {
			const result = schema.validate(value)
			if (result.valid) throw new Error('Expected undefined rejection')
			expect(result.error.errors).toEqual([{ path: [], messages: ['is not undefined'] }])
		}
	})

	it('preserves custom and empty diagnostics', () => {
		for (const message of ['Expected undefined', '']) {
			const result = use(message).validate(null)
			if (result.valid) throw new Error('Expected undefined rejection')
			expect(result.error.errors).toEqual([{ path: [], messages: [message] }])
		}
	})
}
