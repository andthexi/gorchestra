import { expect, expectTypeOf, it } from 'vitest'

import { MaybeString } from './arguments.fixtures.test.js'
import { Argument } from './arguments.js'
import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import type { Acceptance as ValueAcceptance } from './guarantees.js'
import { Use } from './uses.js'
import type { UseInstance } from './uses.js'
import { Validator } from './validators.js'
import type { ValidatorFn } from './validators.js'

type Acceptance = ValueAcceptance<unknown>
const literalArgument = Argument.string()
const literalRule = new Validator<string, [literal: string], false, Acceptance>(
	(literal) => (value, ctx) => (Object.is(value, literal) ? ctx.valid(literal) : ctx.invalid([])),
	false,
	Guarantee.finite((literal) => [literal]),
)

function literal(value: string) {
	return Use.from({ type: 'literal', validator: literalRule, arguments: [literalArgument.value(value)] })
}

function string() {
	return Use.from({
		type: 'string',
		validator: new Validator<string, [], false>(
			() => (value, ctx) =>
				typeof value === 'string' && value.length >= 2 && value.length <= 5
					? ctx.valid(value)
					: ctx.invalid([]),
			false,
			Guarantee.none(),
		),
		arguments: [],
	})
}

it('retains arbitrary proof subjects on Use validation handles and restricts provided comparison handles', async () => {
	const guarantee = Guarantee.compare((value: string) => (provided: string) => provided === value)
	const validator = new Validator<string, [value: string], false, string>(
		(value) => (_input, ctx) => ctx.valid(value),
		false,
		guarantee,
	)
	const use = Use.from({ type: 'data', validator, arguments: [literalArgument.value('hey')] })
	const required = string()
	expectTypeOf<Extract<keyof typeof use, 'guarantee'>>().toEqualTypeOf<never>()
	expect('guarantee' in use).toBe(false)
	expectTypeOf<typeof use>().not.toMatchTypeOf<UseInstance<unknown, Acceptance>>()
	expectTypeOf<Parameters<typeof required.guarantees>[0]>().toEqualTypeOf<UseInstance<unknown, Acceptance>>()
	expect(required.guarantees(literal('hey'))).toBe(true)
	expect(use.assert('ignored')).toBe('hey')
	expect(validator.guarantee.compile('hey')('hey', new ExecutionContext(false))).toBe(true)
	expect(await use.guaranteeAsync(literal('hey'))).toBe(true)
})

it('binds a plain Validator proof privately and preserves it through metadata without recompilation', () => {
	const argument = Argument.string()
	let compilations = 0
	const definition = Guarantee.finite((value: string) => {
		compilations += 1
		return [value]
	})
	const validator = new Validator<string, [value: string], false, Acceptance>(
		(value) => (_input, ctx) => ctx.valid(value),
		false,
		definition,
	)
	const provided = Use.from({ type: 'literal', validator, arguments: [argument.value('hey')] })
	const required = string()

	expect(validator.guarantee).toBe(definition)
	expect('guarantee' in provided).toBe(false)
	expect(required.guarantees(provided)).toBe(true)
	expect(required.guarantees(provided.metadata({ label: 'Copy' }))).toBe(true)
	expect(compilations).toBe(1)
})

it('returns false for explicit None knowledge without executing validators or guessing identity', () => {
	let calls = 0
	const unproved = Use.from({
		type: 'unproved',
		validator: new Validator<string, [], false>(
			() => (value, ctx) => {
				calls += 1
				return ctx.valid(String(value))
			},
			false,
			Guarantee.none(),
		),
		arguments: [],
	})

	expect(unproved.guarantees(unproved)).toBe(false)
	expect(string().guarantees(unproved)).toBe(false)
	expect(calls).toBe(0)
})

it('binds proof once and preserves it through metadata copies without executing provided validation', () => {
	let proofs = 0,
		validationCompilations = 0,
		validations = 0
	const argument = Argument.string()
	const rule = new Validator<string, [literal: string], false, Acceptance>(
		(literal) => {
			validationCompilations += 1
			return (_value, ctx) => {
				validations += 1
				return ctx.valid(literal)
			}
		},
		false,
		Guarantee.finite((literal) => {
			proofs += 1
			return [literal]
		}),
	)
	const provided = Use.from({ type: 'literal', validator: rule, arguments: [argument.value('hey')] })
	const copy = provided.metadata({ label: 'Copied' })
	const required = string()

	expect(proofs).toBe(1)
	expect(validationCompilations).toBe(1)
	expect(validations).toBe(0)
	expect(required.guarantees(provided)).toBe(true)
	expect(required.metadata({ label: 'Required copy' }).guarantees(copy)).toBe(true)
	expect(proofs).toBe(1)
	expect(validationCompilations).toBe(1)
	expect(validations).toBe(0)
	expect(copy.describe()).toEqual({ type: 'literal', arguments: ['hey'], label: 'Copied' })
	expect(copy.describe()).not.toHaveProperty('guarantee')
})

it('preserves omission versus explicit undefined while binding validator-owned proof arguments', () => {
	const calls: [literal: string, suffix?: string][] = []
	const argument = Argument.string()
	const optional = new MaybeString()
	const rule = new Validator<string, [literal: string, suffix?: string], false, Acceptance>(
		(literal, suffix) => (_value, ctx) => ctx.valid(literal + (suffix ?? '')),
		false,
		Guarantee.finite((...args) => {
			calls.push(args)
			return [args[0] + (args[1] ?? '')]
		}),
	)
	const omitted = Use.from({ type: 'literal', validator: rule, arguments: [argument.value('hey')] })
	const explicit = Use.from({
		type: 'literal',
		validator: rule,
		arguments: [argument.value('hey'), optional.value(undefined)],
	})

	expect(calls).toEqual([['hey'], ['hey', undefined]])
	expect(string().guarantees(omitted)).toBe(true)
	expect(string().guarantees(explicit)).toBe(true)
	expect(calls).toHaveLength(2)
})

it('propagates proof binding failures without retrying or returning a partially bound Use', () => {
	const failure = new Error('Cannot bind proof')
	let calls = 0
	const argument = Argument.string()
	const rule = new Validator<string, [literal: string], false, Acceptance>(
		(literal) => (_value, ctx) => ctx.valid(literal),
		false,
		Guarantee.finite(() => {
			calls += 1
			throw failure
		}),
	)

	expect(() => Use.from({ type: 'literal', validator: rule, arguments: [argument.value('hey')] })).toThrow(failure)
	expect(calls).toBe(1)
})

it('propagates required validation errors from a proof without retrying', () => {
	const failure = new Error('Cannot admit value')
	let calls = 0
	const required = Use.from({
		type: 'throwing',
		validator: new Validator<string, [], false>(
			() => () => {
				calls += 1
				throw failure
			},
			false,
			Guarantee.none(),
		),
		arguments: [],
	})

	expect(() => required.guarantees(literal('hey'))).toThrow(failure)
	expect(calls).toBe(1)
})

it('gates async required Uses before executing a provided proof or validator', () => {
	let proofs = 0,
		validations = 0
	const rule = new Validator<string, [], false, Acceptance>(
		() => (_value, ctx) => ctx.invalid([]),
		false,
		Guarantee.compare(() => () => {
			proofs += 1
			return true
		}),
	)
	const provided = Use.from({ type: 'empty', validator: rule, arguments: [] })
	const required = Use.from({
		type: 'async',
		validator: new Validator<string, [], true>(
			() => async (value, ctx) => {
				validations += 1
				return ctx.valid(String(await Promise.resolve(value)))
			},
			true,
			Guarantee.none(),
		),
		arguments: [],
	})

	expectTypeOf<typeof required.guarantees>().toEqualTypeOf<never>()
	expect(() => Reflect.apply(required.guarantees, required, [provided])).toThrow(/asynchronous Use/)
	expect(proofs).toBe(0)
	expect(validations).toBe(0)
})

it('rejects undeclared thenables from required validation without retrying', () => {
	let calls = 0
	const required = Use.from({
		type: 'dishonest',
		validator: new Validator<string, [], false>(
			() =>
				((value: unknown) => {
					calls += 1
					return Promise.resolve({ valid: true, value: String(value) })
				}) as unknown as ValidatorFn<string, false>,
			false,
			Guarantee.none(),
		),
		arguments: [],
	})

	expect(() => required.guarantees(literal('hey'))).toThrow(/thenable/)
	expect(calls).toBe(1)
})

it('uses a synchronous bound proof for an async provided Use without executing its validator', () => {
	let calls = 0
	const argument = Argument.string()
	const rule = new Validator<string, [literal: string], true, Acceptance>(
		(literal) => async (_value, ctx) => {
			calls += 1
			return ctx.valid(await Promise.resolve(literal))
		},
		true,
		Guarantee.finite((literal) => [literal]),
	)
	const provided = Use.from({ type: 'async literal', validator: rule, arguments: [argument.value('hey')] })

	expect(provided.async).toBe(true)
	expect(string().guarantees(provided)).toBe(true)
	expect(calls).toBe(0)
})

it('preserves an explicitly empty output proof without running required validation', () => {
	let calls = 0
	const rule = new Validator<string, [], false, Acceptance>(
		() => (_value, ctx) => ctx.invalid([]),
		false,
		Guarantee.finite(() => []),
	)
	const provided = Use.from({ type: 'empty', validator: rule, arguments: [] })
	const required = Use.from({
		type: 'throwing',
		validator: new Validator<string, [], false>(
			() => () => {
				calls += 1
				throw new Error('Must not run')
			},
			false,
			Guarantee.none(),
		),
		arguments: [],
	})

	expect(required.guarantees(provided)).toBe(true)
	expect(calls).toBe(0)
})

it('requires literal proof success rather than a forged truthy result', () => {
	const rule = new Validator<string, [], false, Acceptance>(
		() => (_value, ctx) => ctx.invalid([]),
		false,
		Guarantee.compare(() => () => 'proven' as unknown as boolean),
	)
	const provided = Use.from({ type: 'forged', validator: rule, arguments: [] })

	expect(string().guarantees(provided)).toBe(false)
})

it('passes the selected execution mode to authored comparison proofs without coupling them to Validator.Async', async () => {
	const modes: boolean[] = []
	const provided = Use.from({
		type: 'comparison',
		validator: new Validator<string, [], false, Acceptance>(
			() => (_value, ctx) => ctx.valid('hey'),
			false,
			Guarantee.compare(() => (accepts, ctx) => {
				if (ctx === undefined) throw new Error('Expected an execution context')
				modes.push(ctx.mode)
				return ctx.map(accepts('hey', ctx), (result) => result === true)
			}),
		),
		arguments: [],
	})
	const required = string()
	expect(required.guarantees(provided)).toBe(true)
	expect(await required.guaranteeAsync(provided)).toBe(true)
	expect(modes).toEqual([false, true])
})

it('rejects a forged asynchronous truthy proof result after awaiting it', async () => {
	const provided = Use.from({
		type: 'forged comparison',
		validator: new Validator<string, [], false, Acceptance>(
			() => (_value, ctx) => ctx.valid('hey'),
			false,
			Guarantee.compare(() => (_accepts, ctx) => {
				if (ctx === undefined) return false
				return ctx.map(true, () => 'proven' as unknown as boolean)
			}),
		),
		arguments: [],
	})
	expect(string().guarantees(provided)).toBe(false)
	expect(await string().guaranteeAsync(provided)).toBe(false)
})

it('offers guaranteeAsync for sync required Uses without changing synchronous results', async () => {
	const required = string()
	expectTypeOf<typeof required.guaranteeAsync>().returns.toEqualTypeOf<Promise<boolean>>()
	for (const [value, expected] of [
		['hey', true],
		['.', false],
		['hello', true],
		['longer', false],
	] as const) {
		const provided = literal(value)
		expect(required.guarantees(provided)).toBe(expected)
		expect(await required.guaranteeAsync(provided)).toBe(expected)
		expect(await required.metadata({ label: 'Copy' }).guaranteeAsync(provided.metadata({ label: 'Copy' }))).toBe(
			expected,
		)
	}
})

it('preserves explicit None knowledge without executing either validator', async () => {
	let calls = 0
	const validator = new Validator<string, [], true>(
		() => async (_value, ctx) => {
			calls += 1
			return ctx.valid(await Promise.resolve('hey'))
		},
		true,
		Guarantee.none(),
	)
	const required = Use.from({ type: 'required', validator, arguments: [] })
	const provided = Use.from({ type: 'missing', validator, arguments: [] })
	expect(await required.guaranteeAsync(provided)).toBe(false)
	expect(await required.guaranteeAsync(string())).toBe(false)
	expect(await required.guaranteeAsync(string().metadata({ label: 'Copy' }))).toBe(false)
	expect(calls).toBe(0)
})

it('allows async provided validators with a bound output proof without executing them', async () => {
	let providedCalls = 0
	const argument = Argument.string()
	const providedValidator = new Validator<string, [value: string], true, Acceptance>(
		(value) => async (_input, ctx) => {
			providedCalls += 1
			return ctx.valid(await Promise.resolve(value))
		},
		true,
		Guarantee.finite((value) => [value]),
	)
	const provided = Use.from({ type: 'provided', validator: providedValidator, arguments: [argument.value('hey')] })
	const required = Use.from({
		type: 'required',
		validator: new Validator<string, [], true>(
			() => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
			true,
			Guarantee.none(),
		),
		arguments: [],
	})
	expect(await required.guaranteeAsync(provided)).toBe(true)
	expect(providedCalls).toBe(0)
})

it('propagates async required validation failures and synchronous proof exceptions without retries', async () => {
	const failure = new Error('Cannot admit asynchronously')
	let calls = 0
	const required = Use.from({
		type: 'throwing',
		validator: new Validator<string, [], true>(
			() => async () => {
				calls += 1
				await Promise.resolve()
				throw failure
			},
			true,
			Guarantee.none(),
		),
		arguments: [],
	})
	await expect(required.guaranteeAsync(literal('hey'))).rejects.toBe(failure)
	expect(calls).toBe(1)
	const proofFailure = new Error('Cannot execute proof')
	const provided = Use.from({
		type: 'throwing proof',
		validator: new Validator<string, [], false, Acceptance>(
			() => (_value, ctx) => ctx.valid('hey'),
			false,
			Guarantee.compare(() => () => {
				throw proofFailure
			}),
		),
		arguments: [],
	})
	await expect(required.guaranteeAsync(provided)).rejects.toBe(proofFailure)
	expect(calls).toBe(1)
})

it('keeps async empty-domain proof success vacuous and rejects forged truthy proof results', async () => {
	let calls = 0
	const required = Use.from({
		type: 'required',
		validator: new Validator<string, [], true>(
			() => async () => {
				calls += 1
				await Promise.resolve()
				throw new Error('Must not run')
			},
			true,
			Guarantee.none(),
		),
		arguments: [],
	})
	const empty = Use.from({
		type: 'empty',
		validator: new Validator<string, [], false, Acceptance>(
			() => (_value, ctx) => ctx.invalid([]),
			false,
			Guarantee.finite(() => []),
		),
		arguments: [],
	})
	const forged = Use.from({
		type: 'forged',
		validator: new Validator<string, [], false, Acceptance>(
			() => (_value, ctx) => ctx.invalid([]),
			false,
			Guarantee.compare(() => () => 'proven' as unknown as boolean),
		),
		arguments: [],
	})
	expect(await required.guaranteeAsync(empty)).toBe(true)
	expect(await required.guaranteeAsync(forged)).toBe(false)
	expect(calls).toBe(0)
})
