import { expect, expectTypeOf, it } from 'vitest'

import { Schema } from './schemas.js'
import {
	ValidationContext,
	ValidationError,
	Validator,
	type ValidationPathError,
	type ValidationResult,
} from './validators.js'

it('binds Validator arguments and returns a value-checking function', () => {
	const validator = new Validator<string, [minimum: number], false>(
		(minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too short'] }]),
		false,
	)
	const validate = validator.compile(3)
	const ctx = new ValidationContext(false)

	expect(validator.async).toBe(false)
	expectTypeOf<Parameters<typeof validator.compile>>().toEqualTypeOf<[minimum: number]>()
	expect(validate('long', ctx)).toEqual({ valid: true, value: 'long' })
	expect(validate('no', ctx)).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [], messages: ['Too short'] }] }) as unknown,
	})
})

it('preserves a Validator’s declared async capability', async () => {
	const validator = new Validator<string, [], true>(
		() => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
		true,
	)

	expect(validator.async).toBe(true)
	expect(await validator.compile()(37, new ValidationContext(true))).toEqual({ valid: true, value: '37' })
})

it('constructs valid and invalid results without changing their payloads', () => {
	const ctx = new ValidationContext(false)
	const value = { text: ' unchanged ' }
	const errors: ValidationPathError[] = [{ path: ['text'], messages: ['Rejected'] }]
	const valid = ctx.valid(value)
	const invalid = ctx.invalid(errors)

	expect(valid).toEqual({ valid: true, value })
	expect(valid.value).toBe(value)
	expect(invalid).toEqual({ valid: false, error: expect.any(ValidationError) as unknown })
	expect(invalid.error.errors).toEqual(errors)
	expect(invalid.error.errors).not.toBe(errors)
	expect(errors).toEqual([{ path: ['text'], messages: ['Rejected'] }])
})

it('runs a synchronous child immediately in synchronous mode', () => {
	const child = Schema.from({
		type: 'child',
		validator: new Validator<string, [], false>(() => (value, ctx) => ctx.valid(String(value).trim()), false),
		arguments: [],
		rules: {},
	})
	const result = new ValidationContext(false).run(child, ' value ')

	expectTypeOf<typeof result>().toEqualTypeOf<ValidationResult<string>>()
	expect(result).toEqual({ valid: true, value: 'value' })
})

it('refuses an asynchronous child in synchronous mode before invoking its validator', () => {
	let calls = 0
	const child = Schema.from({
		type: 'child',
		validator: new Validator<string, [], true>(
			() => async (value, ctx) => {
				calls += 1
				return ctx.valid(String(await Promise.resolve(value)))
			},
			true,
		),
		arguments: [],
		rules: {},
	})

	expect(() => new ValidationContext(false).run(child, 'value')).toThrow(
		'Cannot synchronously run an asynchronous child',
	)
	expect(calls).toBe(0)
})

it.each([false, true])('runs a child with declared async=%s in asynchronous mode', async (async) => {
	const child = Schema.from({
		type: 'child',
		validator: new Validator<string, [], boolean>(() => (value, ctx) => ctx.valid(String(value)), async),
		arguments: [],
		rules: {},
	})
	const result = new ValidationContext(true).run(child, 37)

	expect(result).toBeInstanceOf(Promise)
	expect(await result).toEqual({ valid: true, value: '37' })
})

it('lets a synchronous Validator skip an async child or delegate through the selected context', async () => {
	let calls = 0
	const child = Schema.from({
		type: 'child',
		validator: new Validator<string, [], true>(
			() => async (value, ctx) => {
				calls += 1
				return ctx.valid(String(await Promise.resolve(value)))
			},
			true,
		),
		arguments: [],
		rules: {},
	})
	const validator = new Validator<string, [child: typeof child], false>(
		(child) => (value, ctx) => (value === 'skip' ? ctx.valid(value) : ctx.run(child, value)),
		false,
	)
	const validate = validator.compile(child)

	expect(validator.async).toBe(false)
	expect(calls).toBe(0)
	expect(validate('skip', new ValidationContext(false))).toEqual({ valid: true, value: 'skip' })
	expect(calls).toBe(0)
	expect(() => validate('run', new ValidationContext(false))).toThrow(/asynchronous child/)
	expect(calls).toBe(0)
	expect(await validate('run', new ValidationContext(true))).toEqual({ valid: true, value: 'run' })
	expect(calls).toBe(1)
})

it('preserves child exceptions without retrying execution', async () => {
	const thrown = new Error('authored failure')
	let calls = 0
	const child = Schema.from({
		type: 'child',
		validator: new Validator<string, [], false>(
			() => () => {
				calls += 1
				throw thrown
			},
			false,
		),
		arguments: [],
		rules: {},
	})

	expect(() => new ValidationContext(false).run(child, 'value')).toThrow(thrown)
	await expect(new ValidationContext(true).run(child, 'value')).rejects.toBe(thrown)
	expect(calls).toBe(2)
})
