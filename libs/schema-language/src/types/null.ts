import type { SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Type } from '@gorchestra/schema'

import { errMessage } from './__arguments.js'

export const nullType = Type.from<TypeAuthoring<null, [err?: string], false, Record<never, never>>>({
	label: 'Null',
	arguments: [errMessage],
	async: false,
	compile:
		(err = 'is not null') =>
		(value, ctx) =>
			value === null ? ctx.valid(value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const use = nullType.use('null')

	it('returns null with an exact synchronous, rule-free contract', () => {
		const schema = use()
		expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<null>()
		expectTypeOf<typeof schema.async>().toEqualTypeOf<false>()
		expect(nullType.rules).toEqual({})
		expect(schema.async).toBe(false)
		expect(schema.assert(null)).toBeNull()
		expect(schema.validate(null)).toEqual({ valid: true, value: null })
	})

	it('rejects every non-null value and preserves custom error messages', () => {
		for (const value of [undefined, false, true, 0, '', 'null', [], {}]) {
			expect(use().validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not null'] }] },
			})
		}
		const custom = use('Expected null')
		expect(custom.validate(undefined)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['Expected null'] }] },
		})
		expect(use('').validate(false)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: [''] }] },
		})
	})
}
