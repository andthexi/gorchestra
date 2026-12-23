import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Rule } from './index.js'

it('preserves argument types, validation behavior, and descriptions', () => {
	const minimumLength = new Rule({
		label: 'Minimum length',
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		validate: (value: string, [minimum, message]) => (value.length >= minimum ? true : (message ?? 'Too short')),
	})

	expectTypeOf<Parameters<typeof minimumLength.validate>[1]>().toEqualTypeOf<[number, (string | undefined)?]>()
	expect(minimumLength.validate('text', [3])).toBe(true)
	expect(minimumLength.validate('x', [2, 'Small'])).toBe('Small')
	expect(minimumLength.describe()).toEqual({
		label: 'Minimum length',
		arguments: [{ type: 'number' }, { type: 'optional', argument: { type: 'string' } }],
	})
})

it('rejects required Rule arguments following an optional one', () => {
	expect(
		() =>
			new Rule({
				arguments: [Argument.optional(Argument.string()), Argument.number()],
				validate: (_value: unknown) => true,
			}),
	).toThrow(PipeError)
})
