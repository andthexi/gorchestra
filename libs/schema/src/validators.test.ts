import { expect, expectTypeOf, it } from 'vitest'

import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import type { Acceptance, ProofCompiler } from './guarantees.js'
import { ValidationContext, ValidationError, Validator } from './validators.js'
import type { Runnable, ValidationPathError, ValidationResult, ValidatorFn } from './validators.js'

function runnable<Async extends boolean>(validator: Validator<string, [], Async>): Runnable<string, Async> {
	const validate = validator.compile() as ValidatorFn<string, boolean>
	return {
		async: validator.async,
		validate: ((value: unknown) => validate(value, new ValidationContext(false))) as Runnable<
			string,
			Async
		>['validate'],
		validateAsync: async (value) => await validate(value, new ValidationContext(true)),
		assert: (() => {
			throw new Error('Assertions are not used by child execution')
		}) as unknown as Runnable<string, Async>['assert'],
		assertAsync: () => Promise.reject(new Error('Assertions are not used by child execution')),
	}
}

it('inherits the common execution engine while preserving validation context construction', async () => {
	const sync = new ValidationContext(false)
	const async = new ValidationContext(true)
	expect(sync).toBeInstanceOf(ExecutionContext)
	expect(async).toBeInstanceOf(ExecutionContext)
	expect(sync.mode).toBe(false)
	expect(async.mode).toBe(true)
	expect(sync.execute(false, () => sync.valid(42))).toEqual({ valid: true, value: 42 })
	expect(await async.execute(true, () => Promise.resolve(async.valid(42)))).toEqual({ valid: true, value: 42 })
})

it('binds Validator arguments and returns a value-checking function', () => {
	const validator = new Validator<string, [minimum: number], false>(
		(minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too short'] }]),
		false,
		Guarantee.none(),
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
		Guarantee.none(),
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

it('runs a synchronous child immediately in synchronous mode', () => {
	const child = runnable(
		new Validator<string, [], false>(
			() => (value, ctx) => ctx.valid(String(value).trim()),
			false,
			Guarantee.none(),
		),
	)
	const result = new ValidationContext(false).run(child, ' value ')

	expectTypeOf<typeof result>().toEqualTypeOf<ValidationResult<string>>()
	expect(result).toEqual({ valid: true, value: 'value' })
})

it('refuses an asynchronous child in synchronous mode before invoking its validator', () => {
	let calls = 0
	const child = runnable(
		new Validator<string, [], true>(
			() => async (value, ctx) => {
				calls += 1
				return ctx.valid(String(await Promise.resolve(value)))
			},
			true,
			Guarantee.none(),
		),
	)

	expect(() => new ValidationContext(false).run(child, 'value')).toThrow(
		'Cannot synchronously run an asynchronous child',
	)
	expect(calls).toBe(0)
})

it.each([false, true])('runs a child with declared async=%s in asynchronous mode', async (async) => {
	const child = runnable(
		new Validator<string, [], boolean>(() => (value, ctx) => ctx.valid(String(value)), async, Guarantee.none()),
	)
	const result = new ValidationContext(true).run(child, 37)

	expect(result).toBeInstanceOf(Promise)
	expect(await result).toEqual({ valid: true, value: '37' })
})

it('lets a synchronous Validator skip an async child or delegate through the selected context', async () => {
	let calls = 0
	const child = runnable(
		new Validator<string, [], true>(
			() => async (value, ctx) => {
				calls += 1
				return ctx.valid(String(await Promise.resolve(value)))
			},
			true,
			Guarantee.none(),
		),
	)
	const validator = new Validator<string, [child: typeof child], false>(
		(child) => (value, ctx) => (value === 'skip' ? ctx.valid(value) : ctx.run(child, value)),
		false,
		Guarantee.none(),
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
	const child = runnable(
		new Validator<string, [], false>(
			() => () => {
				calls += 1
				throw thrown
			},
			false,
			Guarantee.none(),
		),
	)

	expect(() => new ValidationContext(false).run(child, 'value')).toThrow(thrown)
	await expect(new ValidationContext(true).run(child, 'value')).rejects.toBe(thrown)
	expect(calls).toBe(2)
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
	expect(validator.guarantee.compile('hey')((value) => value === 'hey', new ExecutionContext(false))).toBe(true)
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
	expect(() => validator.guarantee.compile(42)).toThrow(failure)
	expect(proofs).toBe(1)
})

it('requires explicit Guarantee knowledge without changing validation compilation', () => {
	const none = Guarantee.none()
	let compilations = 0
	const validator = new Validator<number, [value: number], false>(
		(value) => {
			compilations += 1
			return (_input, ctx) => ctx.valid(value)
		},
		false,
		none,
	)

	expect(validator.guarantee).toBe(none)
	expectTypeOf<ConstructorParameters<typeof Validator<number, [value: number], false>>['length']>().toEqualTypeOf<3>()
	expectTypeOf<ConstructorParameters<typeof Validator<number, [value: number], false>>[2]>().toEqualTypeOf<
		Guarantee<ProofCompiler<[value: number], unknown>>
	>()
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
	expect(validator.guarantee.compile(42)((value) => value >= 10, new ExecutionContext(false))).toBe(true)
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

	expect(validator.guarantee.compile('hey')('hey', new ExecutionContext(false))).toBe(true)
	expect(validator.guarantee.compile('hey', undefined)('hey', new ExecutionContext(false))).toBe(true)
	expect(calls).toEqual([['hey'], ['hey', undefined]])
})
