import type { SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Type } from '@gorchestra/schema'

import { errMessage } from './__arguments.js'

export const booleanType = Type.from<TypeAuthoring<boolean, [err?: string], false, Record<never, never>>>({
	label: 'Boolean',
	arguments: [errMessage],
	async: false,
	compile:
		(err = 'is not a boolean') =>
		(value, ctx) =>
			typeof value === 'boolean' ? ctx.valid(value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const use = booleanType.use('boolean')

	it('accepts primitive booleans synchronously without Rules', () => {
		const schema = use()
		expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<boolean>()
		expectTypeOf<typeof schema.async>().toEqualTypeOf<false>()
		expect(schema.async).toBe(false)
		expect(booleanType.rules).toEqual({})
		expect(schema.validate(true)).toEqual({ valid: true, value: true })
		expect(schema.validate(false)).toEqual({ valid: true, value: false })
	})

	it('rejects non-booleans without coercion and uses the supplied message', () => {
		const schema = use()
		for (const value of [undefined, null, 0, 1, 'true', 'false', [], {}, new Boolean(true)]) {
			expect(schema.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not a boolean'] }] },
			})
		}
		expect(use('Expected a flag').validate(1)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['Expected a flag'] }] },
		})
		expect(use('').validate(1)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: [''] }] },
		})
	})
}
