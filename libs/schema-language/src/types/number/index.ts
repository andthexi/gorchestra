import type { TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import { errMessage } from '../__arguments'
import { greaterThanOrEqualRule } from './rules/greater-than-or-equal.js'
import { greaterThanRule } from './rules/greater-than.js'
import { integerRule } from './rules/integer.js'
import { lessThanOrEqualRule } from './rules/less-than-or-equal.js'
import { lessThanRule } from './rules/less-than.js'

const rules = {
	gt: greaterThanRule,
	gte: greaterThanOrEqualRule,
	lt: lessThanRule,
	lte: lessThanOrEqualRule,
	int: integerRule,
}

export const numberType = Type.from<TypeAuthoring<number, [err?: string], false, typeof rules>>({
	label: 'Number',
	async: false,
	arguments: [errMessage],
	guarantee: Guarantee.none(),
	rules,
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

	it('exposes comparison and integer Rules', () => {
		expect(use().gt(3).validate(4)).toEqual({ valid: true, value: 4 })
		expect(use().gte(3).validate(3)).toEqual({ valid: true, value: 3 })
		expect(use().lt(4).validate(3)).toEqual({ valid: true, value: 3 })
		expect(use().lte(3).validate(3)).toEqual({ valid: true, value: 3 })
		expect(use().int().validate(4)).toEqual({ valid: true, value: 4 })
	})
}
