import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from './arguments.js'
import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import type { Acceptance } from './guarantees.js'
import { Schema } from './schemas.js'
import { Use } from './uses.js'
import type { UseDefinition } from './uses.js'
import { ValidationContext, ValidationError, Validator } from './validators.js'
import type { ValidationPathError, ValidationResult } from './validators.js'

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

it('merges repeated validation paths without mutating authored messages on the shared execution engine', () => {
	const ctx = new ValidationContext(false)
	const errors = [
		{ path: ['value'], messages: ['first'] },
		{ path: ['value'], messages: ['second'] },
	]
	const result = ctx.invalid(errors)
	expect(ctx).toBeInstanceOf(ExecutionContext)
	expect(result.error).toBeInstanceOf(ValidationError)
	expect(result.error.errors).toEqual([{ path: ['value'], messages: ['first', 'second'] }])
	expect(errors[0]?.messages).toEqual(['first'])
	expect(ctx.map(ctx.valid(42), (result) => result.value)).toBe(42)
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

it('preserves validation binding while retaining independently compiled proof subjects', async () => {
	let proofs = 0
	const guarantee = Guarantee.compare((value: number) => {
		proofs += 1
		return (provided: string) => provided === String(value)
	})
	const validator = new Validator<number, [value: number], false, string>(
		(value) => (_input, ctx) => ctx.valid(value),
		false,
		guarantee,
	)
	const definition: UseDefinition<number, [value: number], false> = {
		type: 'constant',
		validator,
		arguments: [Argument.number().value(42)],
	}
	const use = Use.from(definition)
	const schema = Schema.from(definition)
	expect(use.validate('ignored')).toEqual({ valid: true, value: 42 })
	expect(await use.validateAsync('ignored')).toEqual({ valid: true, value: 42 })
	expect(schema.assert('ignored')).toBe(42)
	expect(await schema.assertAsync('ignored')).toBe(42)
	expect(schema.describe()).toEqual({ type: 'constant', arguments: [42] })
	expect(proofs).toBe(2)
	expect(validator.guarantee).toBe(guarantee)
})

it('keeps synchronous output knowledge independent of an asynchronous Validator', async () => {
	let validations = 0
	const guarantee = Guarantee.finite((value: string) => [value])
	const validator = new Validator<string, [value: string], true, Acceptance<string>>(
		(value) => async (_input, ctx) => {
			validations += 1
			return ctx.valid(await Promise.resolve(value))
		},
		true,
		guarantee,
	)
	expect(validator.guarantee).toBe(guarantee)
	expect(validator.guarantee?.compile('hey')((value) => value === 'hey', new ExecutionContext(false))).toBe(true)
	expect(validations).toBe(0)
	expect(await validator.compile('hey')('ignored', new ValidationContext(true))).toEqual({
		valid: true,
		value: 'hey',
	})
	expect(validations).toBe(1)
})

it('does not compile a failing proof during construction or validation compilation', () => {
	const failure = new Error('Cannot compile proof')
	let proofs = 0
	const guarantee = Guarantee.compare((_value: number) => {
		proofs += 1
		throw failure
	})
	const validator = new Validator<number, [value: number], false>(
		(value) => (_input, ctx) => ctx.valid(value),
		false,
		guarantee,
	)
	expect(validator.compile(42)('ignored', new ValidationContext(false))).toEqual({ valid: true, value: 42 })
	expect(proofs).toBe(0)
	expect(() => validator.guarantee?.compile(42)).toThrow(failure)
	expect(proofs).toBe(1)
})

it('preserves ordinary Validator construction and compilation when no guarantee is declared', () => {
	let compilations = 0
	const validator = new Validator<number, [value: number], false>((value) => {
		compilations += 1
		return (_input, ctx) => ctx.valid(value)
	}, false)

	expect(validator.guarantee).toBeUndefined()
	expect(validator.async).toBe(false)
	expect(compilations).toBe(0)
	expectTypeOf<typeof validator.compile>().parameters.toEqualTypeOf<[value: number]>()
	expect(validator.compile(42)('ignored', new ValidationContext(false))).toEqual({ valid: true, value: 42 })
	expect(compilations).toBe(1)
})

it('owns the original Guarantee privately without executing its compiler during construction', () => {
	let proofs = 0,
		validations = 0
	const guarantee = Guarantee.finite((value: number) => {
		proofs += 1
		return [value]
	})
	const validator = new Validator<number, [value: number], false, (value: number) => boolean>(
		(value) => {
			validations += 1
			return (_input, ctx) => ctx.valid(value)
		},
		false,
		guarantee,
	)

	expect(validator.guarantee).toBe(guarantee)
	expect(Reflect.set(validator, 'guarantee', undefined)).toBe(false)
	expect(proofs).toBe(0)
	expect(validations).toBe(0)
	expect(validator.guarantee?.compile(42)((value) => value >= 10, new ExecutionContext(false))).toBe(true)
	expect(proofs).toBe(1)
	expect(validations).toBe(0)
	expect(validator.compile(42)('ignored', new ValidationContext(false))).toEqual({ valid: true, value: 42 })
	expect(validations).toBe(1)
})

it('retains optional guarantee compiler arguments without an extra binding wrapper', () => {
	const calls: [value: string, suffix?: string][] = []
	const guarantee = Guarantee.compare((...args: [value: string, suffix?: string]) => {
		calls.push(args)
		return (provided: string) => provided === args[0] + (args[1] ?? '')
	})
	const validator = new Validator<string, [value: string, suffix?: string], false, string>(
		(value, suffix) => (_input, ctx) => ctx.valid(value + (suffix ?? '')),
		false,
		guarantee,
	)

	expect(validator.guarantee?.compile('hey')('hey', new ExecutionContext(false))).toBe(true)
	expect(validator.guarantee?.compile('hey', undefined)('hey', new ExecutionContext(false))).toBe(true)
	expect(calls).toEqual([['hey'], ['hey', undefined]])
})
