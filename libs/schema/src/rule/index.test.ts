import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Schema } from '../schema/index.js'
import { Rule } from './index.js'

it('binds typed arguments into a Schema compiler and describes private metadata', () => {
	const compile = (minimum: number, message?: string) =>
		Schema.from<string>((value) =>
			typeof value === 'string' && value.length >= minimum
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: [message ?? 'Too short'] }] },
		)
	const minimumLength = Rule.from({
		label: 'Minimum length',
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile,
	})

	expectTypeOf<typeof minimumLength.compile>().toEqualTypeOf<typeof compile>()
	expect(minimumLength.compile(3).validate('text')).toEqual({ valid: true, value: 'text' })
	expect(minimumLength.compile(2, 'Small').validate('x')).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['Small'] }],
	})
	expect(minimumLength.describe()).toEqual({
		label: 'Minimum length',
		arguments: [{ type: 'number' }, { type: 'optional', argument: { type: 'string' } }],
	})
	expect('arguments' in minimumLength).toBe(false)
	expect('label' in minimumLength).toBe(false)
})

it('rejects required Rule arguments following an optional one', () => {
	expect(() =>
		Rule.from({
			arguments: [Argument.optional(Argument.string()), Argument.number()],
			compile: () => Schema.from(() => ({ valid: true, value: undefined })),
		}),
	).toThrow(PipeError)
})
