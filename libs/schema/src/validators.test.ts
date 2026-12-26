import { expect, expectTypeOf, it } from 'vitest'

import { ExecutionContext } from './execution.js'
import { Schema } from './schemas.js'
import {
	ValidationContext,
	ValidationError,
	Validator,
	type ValidationPathError,
	type ValidationResult,
} from './validators.js'

it('inherits the common execution engine while preserving validation context construction', async () => {
	const sync = new ValidationContext(false)
	const async = new ValidationContext(true)
	expect(sync).toBeInstanceOf(ExecutionContext)
	expect(async).toBeInstanceOf(ExecutionContext)
	expect(sync.mode).toBe(false)
	expect(async.mode).toBe(true)
	expect(sync.execute(false, () => sync.valid(42))).toEqual({ valid: true, value: 42 })
	expect(await async.execute(true, () => Promise.resolve(async.valid(42)))).toEqual({ valid: true, value: 42 })
	let invoked = false
	expect(() =>
		sync.execute(true, () => {
			invoked = true
			return Promise.resolve(true)
		}),
	).toThrow(/asynchronous operation/)
	expect(invoked).toBe(false)
})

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

it('maps values immediately in synchronous mode', () => {
	const ctx = new ValidationContext(false)
	let calls = 0
	const result = ctx.map(3, (value) => {
		calls += 1
		return value * 2
	})

	expectTypeOf<typeof result>().toEqualTypeOf<number>()
	expect(result).toBe(6)
	expect(calls).toBe(1)
})

it('maps and awaits values in asynchronous mode without retrying failures', async () => {
	const ctx = new ValidationContext(true)
	let calls = 0
	const result = ctx.map(Promise.resolve(3), async (value) => {
		calls += 1
		return (await Promise.resolve(value)) * 2
	})

	expectTypeOf<typeof result>().toEqualTypeOf<Promise<number>>()
	expect(calls).toBe(0)
	expect(await result).toBe(6)
	expect(calls).toBe(1)
	const failure = new Error('Original mapping failure')
	await expect(
		ctx.map(3, () => {
			calls += 1
			throw failure
		}),
	).rejects.toBe(failure)
	expect(calls).toBe(2)
})

it('refuses input and output thenables in synchronous mode without retrying', () => {
	const ctx = new ValidationContext(false)
	let calls = 0

	expect(() =>
		ctx.map(Promise.resolve(3), (value) => {
			calls += 1
			return value
		}),
	).toThrow(/thenable/)
	expect(calls).toBe(0)
	expect(() =>
		ctx.map(3, (value) => {
			calls += 1
			return Promise.resolve(value)
		}),
	).toThrow(/thenable/)
	expect(calls).toBe(1)
})

it('runs a synchronous child immediately in synchronous mode', () => {
	const child = Schema.from({
		type: 'child',
		validator: new Validator<string, [], false>(() => (value, ctx) => ctx.valid(String(value).trim()), false),
		arguments: [],
		availableUses: {},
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
		availableUses: {},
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
		availableUses: {},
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
		availableUses: {},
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
		availableUses: {},
	})

	expect(() => new ValidationContext(false).run(child, 'value')).toThrow(thrown)
	await expect(new ValidationContext(true).run(child, 'value')).rejects.toBe(thrown)
	expect(calls).toBe(2)
})
