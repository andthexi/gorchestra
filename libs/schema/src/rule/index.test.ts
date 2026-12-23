import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import type { Schema } from '../schema/index.js'
import type { Validator } from '../shared.js'
import { Rule } from './index.js'

it('binds typed arguments into a Schema compiler and describes private metadata', () => {
	const compile =
		(minimum: number, message?: string): Validator<string> =>
		(value) =>
			typeof value === 'string' && value.length >= minimum
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: [message ?? 'Too short'] }] }
	const minimumLength = Rule.from({
		label: 'Minimum length',
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile,
	})

	expectTypeOf<typeof compile>().toEqualTypeOf<(minimum: number, message?: string) => Validator<string>>()
	expectTypeOf<typeof minimumLength.compile>().toEqualTypeOf<(minimum: number, message?: string) => Schema<string>>()
	expect(typeof compile(3)).toBe('function')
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
			compile: () => (_value: unknown) => ({ valid: true, value: undefined }),
		}),
	).toThrow(PipeError)
})

it('rejects a non-validator returned by a Rule compiler', () => {
	const invalid = Rule.from({ compile: () => 1 as never })
	expect(() => invalid.compile()).toThrow(PipeError)
})
