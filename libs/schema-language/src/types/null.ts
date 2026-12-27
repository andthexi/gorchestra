import type { TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import { errMessage } from './__arguments.js'

export const nullType = Type.from<TypeAuthoring<null, [err?: string], false, Record<never, never>>>({
	label: 'Null',
	async: false,
	guarantee: Guarantee.none(),
	arguments: [errMessage],
	compile:
		(err = 'is not null') =>
		(value, ctx) =>
			value === null ? ctx.valid(value) : ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const use = nullType.use('null')

	it('accepts null', () => {
		const schema = use()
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
