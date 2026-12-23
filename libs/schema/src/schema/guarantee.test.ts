import { expect, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Guarantee } from '../guarantee/index.js'
import { Language } from '../language/index.js'
import type { Validator } from '../shared.js'
import { Type } from '../type/index.js'

it('proves every accepted value from an authored finite Type domain against a required Type', () => {
	const literal = Type.from({
		arguments: [Argument.string()],
		guarantee: Guarantee.domain(([value]: readonly [string]) => [value]),
		compile:
			(expected: string): Validator<string> =>
			(value) =>
				typeof value === 'string' && Object.is(value, expected)
					? { valid: true, value }
					: { valid: false, errors: [{ path: [], messages: ['Different text'] }] },
	})
	const text = Type.from({
		compile: (): Validator<string> => (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Not text'] }] },
	})
	const s = Language.from({ literal, text }).compile()

	expect(s.text().guarantee(s.literal('hello'))).toBe(true)
	expect(s.text().guarantee(s.literal(''))).toBe(true)
})
