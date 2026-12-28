import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from './arguments.js'
import { Guarantee } from './guarantees.js'
import type { Acceptance as ValueAcceptance } from './guarantees.js'
import { Schema } from './schemas.js'
import { Use } from './uses.js'
import type { UseInstance } from './uses.js'
import { Validator } from './validators.js'

type Acceptance = ValueAcceptance<unknown>

const literalArgument = Argument.string()
const literalRule = new Validator<string, [literal: string], false, Acceptance>(
	(literal) => (value, ctx) => (Object.is(value, literal) ? ctx.valid(literal) : ctx.invalid([])),
	false,
	Guarantee.finite((literal) => [literal]),
)

function literal(value: string) {
	return Schema.from({ type: 'literal', validator: literalRule, arguments: [literalArgument.value(value)] })
}

const lengthArgument = Argument.number()
const minimum = new Validator<string, [minimum: number], false>(
	(minimum) => (value, ctx) =>
		typeof value === 'string' && value.length >= minimum
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: ['Too short'] }]),
	false,
	Guarantee.none(),
)
const maximum = new Validator<string, [maximum: number], false>(
	(maximum) => (value, ctx) =>
		typeof value === 'string' && value.length <= maximum
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: ['Too long'] }]),
	false,
	Guarantee.none(),
)

function string() {
	return Schema.from({
		type: 'string',
		validator: new Validator<string, [], false>(
			() => (value, ctx) =>
				typeof value === 'string'
					? ctx.valid(value)
					: ctx.invalid([{ path: [], messages: ['Expected string'] }]),
			false,
			Guarantee.none(),
		),
		arguments: [],
		availableUses: {
			min: (value: number) =>
				Use.from({ type: 'min', validator: minimum, arguments: [lengthArgument.value(value)] }),
			max: (value: number) =>
				Use.from({ type: 'max', validator: maximum, arguments: [lengthArgument.value(value)] }),
		},
	})
}

it('retains typed base knowledge through chaining while refusing unsafe provider composition', () => {
	const validator = new Validator<string, [value: string], false, string>(
		(value) => (_input, ctx) => ctx.valid(value),
		false,
		Guarantee.compare((value) => (provided: string) => provided === value),
	)
	const transform = Use.from({ type: 'transform', validator, arguments: [literalArgument.value('hey')] })
	const base = Schema.from({
		type: 'base',
		validator,
		arguments: [literalArgument.value('hey')],
		availableUses: { transform: () => transform },
	})
	const chained = base.transform().metadata({ label: 'Copy' })
	expectTypeOf<typeof chained>().not.toMatchTypeOf<UseInstance<unknown, Acceptance>>()
	expect('guarantee' in chained).toBe(false)
	expect(chained.assert('ignored')).toBe('hey')
})

it('runs inherited Use.guarantees against the complete required string Schema', () => {
	const required = string().min(2).max(5)
	const hey = literal('hey')
	const dot = literal('.')

	expectTypeOf<typeof required.guarantees>().returns.toEqualTypeOf<boolean>()
	expect(required).toBeInstanceOf(Use)
	expect(required.guarantees(hey)).toBe(true)
	expect(required.guarantees(dot)).toBe(false)
	expect(required.guarantees(literal('hello'))).toBe(true)
	expect(required.guarantees(literal('longer'))).toBe(false)
	expect(string().guarantees(required)).toBe(false)
	expect(hey.validate('hey')).toEqual({ valid: true, value: 'hey' })
	expect(dot.validate('.')).toEqual({ valid: true, value: '.' })
})

it('does not use a provided Schema base proof after applied Uses change its output', () => {
	const upper = Use.from({
		type: 'upper',
		validator: new Validator<string, [], false>(
			() => (value, ctx) => ctx.valid(String(value).toUpperCase()),
			false,
			Guarantee.none(),
		),
		arguments: [],
	})
	const base = Schema.from({
		type: 'literal',
		validator: literalRule,
		arguments: [literalArgument.value('hey')],
		availableUses: { upper: () => upper },
	})
	const provided = base.upper()
	const required = Use.from({
		type: 'hey',
		validator: new Validator<string, [], false>(
			() => (value, ctx) =>
				value === 'hey' ? ctx.valid(value) : ctx.invalid([{ path: [], messages: ['Expected hey'] }]),
			false,
			Guarantee.none(),
		),
		arguments: [],
	})

	expect(required.guarantees(literal('hey'))).toBe(true)
	expect(provided.validate('hey')).toEqual({ valid: true, value: 'HEY' })
	expect(required.guarantees(provided)).toBe(false)
	expect(required.guarantees(provided.metadata({ label: 'Copy' }))).toBe(false)
	expect(required.guarantees(base)).toBe(true)
	expect(required.guarantees(base.metadata({ label: 'Original branch' }))).toBe(true)
})

it('awaits the complete async required Schema pipeline and its authoritative transformations', async () => {
	let transformations = 0
	const trim = Use.from({
		type: 'trim',
		validator: new Validator<string, [], true>(
			() => async (value, ctx) => {
				transformations += 1
				return ctx.valid(String(await Promise.resolve(value)).trim())
			},
			true,
			Guarantee.none(),
		),
		arguments: [],
	})
	const required = Schema.from({
		type: 'string',
		validator: new Validator<string, [], false>(
			() => (value, ctx) => ctx.valid(String(value)),
			false,
			Guarantee.none(),
		),
		arguments: [],
		availableUses: {
			trim: () => trim,
			min: (value: number) =>
				Use.from({ type: 'min', validator: minimum, arguments: [lengthArgument.value(value)] }),
			max: (value: number) =>
				Use.from({ type: 'max', validator: maximum, arguments: [lengthArgument.value(value)] }),
		},
	})
		.trim()
		.min(2)
		.max(5)

	expect(required.async).toBe(true)
	expectTypeOf<typeof required.guarantees>().toEqualTypeOf<never>()
	expect(() => Reflect.apply(required.guarantees, required, [literal('  hey  ')])).toThrow(/asynchronous Use/)
	expect(transformations).toBe(0)
	expect(await required.guaranteeAsync(literal('  hey  '))).toBe(true)
	expect(await required.guaranteeAsync(literal('.'))).toBe(false)
	expect(await required.guaranteeAsync(literal('  longer  '))).toBe(false)
	expect(await required.metadata({ label: 'Copy' }).guaranteeAsync(literal('hey'))).toBe(true)
	expect(transformations).toBe(4)
})
