import type { TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import { errMessage } from '../__arguments'

export const numberType = Type.from<TypeAuthoring<number, [err?: string], false, Record<never, never>>>({
	label: 'Number',
	async: false,
	guarantee: Guarantee.none(),
	arguments: [errMessage],
	compile:
		(err = 'is not a number') =>
		(value, ctx) =>
			typeof value === 'number' && Number.isFinite(value)
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	const use = numberType.use('number')

	it('accepts finite numbers and rejects non-numbers and infinities', () => {
		const number = use()
		expect(number.validate(4)).toEqual({ valid: true, value: 4 })
		expect(number.validate(Infinity)).toMatchObject({ valid: false })
		expect(number.validate('4')).toMatchObject({ valid: false })
	})
}
