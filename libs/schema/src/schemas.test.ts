import { expect, expectTypeOf, it } from 'vitest'

import { MaybeString } from './arguments.fixtures.test.js'
import { Argument } from './arguments.js'
import { ArgumentValue } from './argumentValues.js'
import { Guarantee } from './guarantees.js'
import { Rule } from './rules.js'
import { Schema } from './schemas.js'
import { Type } from './types.js'
import type { TypeAuthoring } from './types.js'
import { Use } from './uses.js'
import type { UseFactory } from './uses.js'
import { Validator } from './validators.js'
import type { Runnable } from './validators.js'

const text = new Validator<string, [], false>(
	() => (value, ctx) =>
		typeof value === 'string' ? ctx.valid(value) : ctx.invalid([{ path: [], messages: ['Expected text'] }]),
	false,
	Guarantee.none(),
)

function factory<Value, Args extends unknown[], Async extends boolean>(
	name: string,
	validator: Validator<Value, Args, Async, never>,
	descriptors: {
		[Index in keyof Args]-?: Argument<
			Args[Index],
			Parameters<Argument<Args[Index]>['restore']>[0],
			Record<never, never> extends Pick<Args, Index> ? true : false
		>
	},
) {
	return (...args: Args) =>
		Use.from({
			type: name,
			validator,
			arguments: args.map((value, index) => descriptors[index]!.value(value)) as {
				[Index in keyof Args]: ArgumentValue<Args[Index], unknown>
			},
		})
}

it('compiles raw values once without describing arguments or recompiling metadata copies', () => {
	let baseCompilations = 0
	let ruleCompilations = 0
	let descriptions = 0
	const prefixed = new Validator<string, [prefix: string], false>(
		(prefix) => {
			baseCompilations += 1
			expect(prefix).toBe('prefix:')
			return (value, ctx) => ctx.valid(prefix + String(value))
		},
		false,
		Guarantee.none(),
	)
	const minimum = new Validator<string, [minimum: number], false>(
		(minimum) => {
			ruleCompilations += 1
			expect(minimum).toBe(8)
			return (value, ctx) =>
				typeof value === 'string' && value.length >= minimum
					? ctx.valid(value)
					: ctx.invalid([{ path: [], messages: ['Too short'] }])
		},
		false,
		Guarantee.none(),
	)
	const original = Schema.from({
		type: 'prefixed',
		validator: prefixed,
		arguments: [
			new ArgumentValue('prefix:', (value) => {
				descriptions += 1
				return value
			}),
		],
		availableUses: {
			min: (value: number) =>
				Schema.from({
					type: 'min',
					validator: minimum,
					arguments: [
						new ArgumentValue(value, (value) => {
							descriptions += 1
							return value
						}),
					],
					availableUses: {},
				}),
		},
	})
	const checked = original.min(8).metadata({ label: 'Checked' })

	expect(baseCompilations).toBe(1)
	expect(ruleCompilations).toBe(1)
	expect(descriptions).toBe(0)
	expect(checked.validate('x')).toEqual({ valid: true, value: 'prefix:x' })
	expect(descriptions).toBe(0)
	expect(checked.describe()).toEqual({
		type: 'prefixed',
		arguments: ['prefix:'],
		uses: [{ type: 'min', arguments: [8] }],
		label: 'Checked',
	})
	expect(descriptions).toBe(2)
})

it('provides immutable fluent chains and describes only names, values, and instance metadata', () => {
	const minimum = Rule.from<UseFactory<string, [minimum: number], false>>({
		guarantee: Guarantee.none(),
		label: 'Minimum length',
		description: 'Minimum characters',
		arguments: [Argument.number({ label: 'Minimum' })],
		async: false,
		compile: (minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too short'] }]),
	})
	const maximum = Rule.from<UseFactory<string, [maximum: number], false>>({
		guarantee: Guarantee.none(),
		label: 'Maximum length',
		arguments: [Argument.number({ label: 'Maximum' })],
		async: false,
		compile: (maximum) => (value, ctx) =>
			typeof value === 'string' && value.length <= maximum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too long'] }]),
	})
	const original = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: {
			min: factory('min', minimum, [Argument.number()]),
			max: factory('max', maximum, [Argument.number()]),
		},
	})
	const checked = original.min(2).max(4).metadata({ description: 'Short text' })

	expectTypeOf<typeof checked.async>().toEqualTypeOf<false>()
	expect(checked.validate('abc')).toEqual({ valid: true, value: 'abc' })
	expect(checked.validate('a')).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [], messages: ['Too short'] }] }) as unknown,
	})
	expect(original.describe()).toEqual({ type: 'string' })
	expect(checked.describe()).toEqual({
		type: 'string',
		uses: [
			{ type: 'min', arguments: [2] },
			{ type: 'max', arguments: [4] },
		],
		description: 'Short text',
	})
})

it('removes used methods at runtime while preserving unused methods and original branches', () => {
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
	const original = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: {
			min: factory('min', minimum, [Argument.number()]),
			max: factory('max', maximum, [Argument.number()]),
		},
	})
	const first = original.min(1)
	const annotated = first.metadata({ label: 'First' })
	const complete = annotated.max(3)

	expect('min' in original).toBe(true)
	expect('max' in original).toBe(true)
	expect('min' in first).toBe(false)
	expect('max' in first).toBe(true)
	expect('min' in annotated).toBe(false)
	expect('max' in annotated).toBe(true)
	expect('min' in complete).toBe(false)
	expect('max' in complete).toBe(false)
	expect(complete.validate('abc')).toEqual({ valid: true, value: 'abc' })
	expect(complete.describe()).toEqual({
		type: 'string',
		label: 'First',
		uses: [
			{ type: 'min', arguments: [1] },
			{ type: 'max', arguments: [3] },
		],
	})
	expect(original.min(2).describe().uses).toEqual([{ type: 'min', arguments: [2] }])
})

it('uses a Type’s factories while returning detached reconstruction recipes', () => {
	const minimum = Rule.from<UseFactory<string, [minimum: number], false>>({
		guarantee: Guarantee.none(),
		label: 'Minimum length',
		arguments: [Argument.number({ label: 'Minimum' })],
		async: false,
		compile: (minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too short'] }]),
	})
	const maximum = Argument.number({ label: 'Maximum' })
	const type = Type.from<TypeAuthoring<string, [maximum: number], false, { min: typeof minimum }>>({
		guarantee: Guarantee.none(),
		arguments: [maximum],
		async: false,
		compile: (maximum) => (value, ctx) =>
			typeof value === 'string' && value.length <= maximum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too long'] }]),
		rules: { min: minimum },
	})
	const schema = Schema.from({
		type: 'string',
		validator: type,
		arguments: [maximum.value(4)],
		availableUses: { min: factory('min', type.rules.min, [Argument.number()]) },
	}).min(3)
	const expected = { type: 'string', arguments: [4], uses: [{ type: 'min', arguments: [3] }] }
	const description = schema.describe()

	expect(description).toEqual(expected)
	description.arguments![0] = 99
	description.uses![0]!.type = 'Changed'
	description.uses![0]!.arguments![0] = 99
	expect(schema.describe()).toEqual(expected)
	expect(minimum.describe().arguments?.[0]?.label).toBe('Minimum')
	expect(maximum.describe().label).toBe('Maximum')
	expect(schema.validate('abc')).toEqual({ valid: true, value: 'abc' })
})

it('describes only supplied Rule values and preserves optional argument arity', () => {
	const arities: number[] = []
	const check = Rule.from<UseFactory<string, [minimum: number, message?: string], false>>({
		guarantee: Guarantee.none(),
		label: 'Check',
		arguments: [Argument.number(), new MaybeString({ label: 'Message' })],
		async: false,
		compile: (...args) => {
			arities.push(args.length)
			return (value, ctx) =>
				typeof value === 'string' && value.length >= args[0]
					? ctx.valid(value)
					: ctx.invalid([{ path: [], messages: [args[1] ?? 'Too short'] }])
		},
	})
	const original = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: { check: factory('check', check, [Argument.number(), new MaybeString()]) },
	})
	const omitted = original.check(2)
	const explicit = original.check(2, undefined)
	const custom = original.check(2, 'Custom')

	expect(arities).toEqual([1, 2, 2])
	expect(omitted.describe().uses).toEqual([{ type: 'check', arguments: [2] }])
	expect(explicit.describe().uses?.[0]?.arguments).toEqual([2, undefined])
	expect(custom.describe().uses?.[0]?.arguments).toEqual([2, 'Custom'])
	expect(custom.validate('x')).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [], messages: ['Custom'] }] }) as unknown,
	})
})

it.each([false, true])('preserves outputs, Rule order, and merged failures in async mode=%s', async (async) => {
	const calls: string[] = []
	const trim = Rule.from<UseFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => (value, ctx) => {
			calls.push('trim')
			return ctx.valid(String(value).trim())
		},
	})
	const fail = Rule.from<UseFactory<string, [message: string], false>>({
		guarantee: Guarantee.none(),
		arguments: [Argument.string()],
		async: false,
		compile: (message) => (_value, ctx) => {
			calls.push(message)
			return ctx.invalid([{ path: ['field'], messages: [message] }])
		},
	})
	const observe = Rule.from<UseFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => (value, ctx) => {
			calls.push(String(value))
			return ctx.valid(String(value))
		},
	})
	const schema = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: {
			trim: factory('trim', trim, []),
			first: factory('first', fail, [Argument.string()]),
			second: factory('second', fail, [Argument.string()]),
			observe: factory('observe', observe, []),
		},
	})
		.trim()
		.first('first')
		.second('second')
		.observe()
	const result = async ? await schema.validateAsync(' text ') : schema.validate(' text ')

	expect(result).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: ['field'], messages: ['first', 'second'] }] }) as unknown,
	})
	expect(calls).toEqual(['trim', 'first', 'second', 'text'])
	calls.length = 0
	const invalid = async ? await schema.validateAsync(37) : schema.validate(37)
	expect(invalid).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [], messages: ['Expected text'] }] }) as unknown,
	})
	expect(calls).toEqual([])
})

it('promotes applied async Rules and retains capability after removing their methods', async () => {
	let calls = 0
	const delayed = Rule.from<UseFactory<string, [], true>>({
		guarantee: Guarantee.none(),
		label: 'Delayed',
		arguments: [],
		async: true,
		compile: () => async (value, ctx) => {
			calls += 1
			return ctx.valid(String(await Promise.resolve(value)))
		},
	})
	const original = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: { delayed: factory('delayed', delayed, []) },
	})
	const checked = original.delayed().metadata({ label: 'Async' })

	expectTypeOf<typeof original.async>().toEqualTypeOf<false>()
	expectTypeOf<typeof checked.async>().toEqualTypeOf<true>()
	expect(original.validate('value')).toEqual({ valid: true, value: 'value' })
	expect(() => Reflect.apply(checked.validate, checked, ['value'])).toThrow(/asynchronous Use/)
	expect('delayed' in checked).toBe(false)
	expect(calls).toBe(0)
	expect(checked.describe().uses).toEqual([{ type: 'delayed' }])
	expect(await checked.validateAsync('value')).toEqual({ valid: true, value: 'value' })
	expect(calls).toBe(1)
})

it('propagates bound Rule exceptions and rejections without retrying them', async () => {
	const thrown = new Error('Original Rule failure')
	let calls = 0
	const throwing = Rule.from<UseFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => () => {
			calls += 1
			throw thrown
		},
	})
	const sync = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: { throwing: factory('throwing', throwing, []) },
	}).throwing()

	expect(() => sync.validate('value')).toThrow(thrown)
	await expect(sync.validateAsync('value')).rejects.toBe(thrown)
	expect(calls).toBe(2)
	calls = 0
	const rejecting = Rule.from<UseFactory<string, [], true>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: true,
		compile: () => () => {
			calls += 1
			return Promise.reject(thrown)
		},
	})
	const async = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: { rejecting: factory('rejecting', rejecting, []) },
	}).rejecting()

	await expect(async.validateAsync('value')).rejects.toBe(thrown)
	expect(calls).toBe(1)
})

it('does not turn an empty returned Rule failure into success', () => {
	const fail = Rule.from<UseFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => (_value, ctx) => ctx.invalid([]),
	})
	const schema = Schema.from({
		type: 'string',
		validator: text,
		arguments: [],
		availableUses: { fail: factory('fail', fail, []) },
	}).fail()

	expect(schema.validate('value')).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [] }) as unknown,
	})
})

it('inherits Runnable entry points that execute the complete composed Schema', async () => {
	const validator = new Validator<string, [], false>(
		() => (value, ctx) => ctx.valid(String(value).toUpperCase()),
		false,
		Guarantee.none(),
	)
	const upper = Use.from({ type: 'upper', validator, arguments: [] })
	const schema = Schema.from({
		type: 'text',
		validator: text,
		arguments: [],
		availableUses: { upper: () => upper },
	}).upper()

	expect(schema.validate('value')).toEqual({ valid: true, value: 'VALUE' })
	expect(schema.assert('value')).toBe('VALUE')
	expect(await schema.validateAsync('value')).toEqual({ valid: true, value: 'VALUE' })
	expect(await schema.assertAsync('value')).toBe('VALUE')
	expect(schema.metadata({ label: 'Copy' }).assert('value')).toBe('VALUE')
	expectTypeOf<typeof schema>().toMatchTypeOf<Runnable<string, false>>()
})

it('chains bound Uses while retaining remaining fluent methods and metadata', () => {
	const firstUse = Use.from({ type: 'first', validator: text, arguments: [], label: 'First' })
	const secondUse = Use.from({ type: 'second', validator: text, arguments: [], description: 'Second' })
	const original = Schema.from({
		type: 'text',
		validator: text,
		arguments: [],
		availableUses: { first: () => firstUse, second: () => secondUse },
	})
	const first = original.chain('first', firstUse).metadata({ label: 'Parent' })
	const complete = first.second()

	expectTypeOf<typeof first.async>().toEqualTypeOf<false>()
	expectTypeOf<typeof first.second>().toBeFunction()
	expect(original.describe()).toEqual({ type: 'text' })
	expect('first' in first).toBe(false)
	expect('second' in first).toBe(true)
	expect(complete.describe()).toEqual({
		type: 'text',
		label: 'Parent',
		uses: [
			{ type: 'first', label: 'First' },
			{ type: 'second', description: 'Second' },
		],
	})
	expect(complete.validate('value')).toEqual({ valid: true, value: 'value' })
})

it('keeps indeterminate async capability synchronized between direct and fluent chaining', async () => {
	let calls = 0
	const validator = new Validator<string, [], boolean>(
		() => async (value, ctx) => {
			calls += 1
			return ctx.valid(String(await Promise.resolve(value)))
		},
		true,
		Guarantee.none(),
	)
	const maybe = Use.from({ type: 'maybe', validator, arguments: [] })
	const original = Schema.from({
		type: 'text',
		validator: text,
		arguments: [],
		availableUses: { maybe: () => maybe },
	})
	const direct = original.chain('maybe', maybe)
	const fluent = original.maybe()

	expectTypeOf<typeof direct.async>().toEqualTypeOf<boolean>()
	expectTypeOf<typeof fluent.async>().toEqualTypeOf<boolean>()
	expectTypeOf<typeof direct.validate>().toEqualTypeOf<never>()
	expectTypeOf<typeof fluent.validate>().toEqualTypeOf<never>()
	expect(direct.async).toBe(true)
	expect(() => (direct as unknown as Runnable<string, false>).validate('value')).toThrow(/asynchronous/)
	expect(calls).toBe(0)
	expect(await direct.validateAsync('value')).toEqual({ valid: true, value: 'value' })
	expect(calls).toBe(1)
	expect(fluent.metadata({ label: 'Copy' }).async).toBe(true)
})

it('rejects unavailable, repeated, and mismatched uses without executing or describing them', () => {
	let executions = 0,
		descriptions = 0
	const validator = new Validator<string, [configuration: string], false>(
		() => (value, ctx) => {
			executions += 1
			return ctx.valid(String(value))
		},
		false,
		Guarantee.none(),
	)
	const argument = new ArgumentValue('configuration', () => {
		descriptions += 1
		throw new Error('Unexpected description')
	})
	const use = Use.from({ type: 'first', validator, arguments: [argument] })
	const mismatched = Use.from({ type: 'other', validator, arguments: [argument] })
	const original = Schema.from({
		type: 'text',
		validator: text,
		arguments: [],
		availableUses: { first: () => use },
	})
	const first = original.chain('first', use)

	expect(() => original.chain('missing' as 'first', use)).toThrow(/not available/)
	expect(() => first.chain('first' as never, use)).toThrow(/not available/)
	expect(() => original.chain('first', mismatched)).toThrow(/does not match/)
	expect(executions).toBe(0)
	expect(descriptions).toBe(0)
})

it('refuses use names that collide with Schema members', () => {
	const rule = Rule.from<UseFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	expect(() =>
		Schema.from({
			type: 'string',
			validator: text,
			arguments: [],
			availableUses: { metadata: factory('metadata', rule, []) },
		}),
	).toThrow('Use metadata collides with a Schema member')
})

it('preserves transformed values for later Uses while keeping an earlier failure authoritative', async () => {
	const seen: unknown[] = []
	const trim = Use.from({
		type: 'trim',
		validator: new Validator<string, [], false>(
			() => (value, ctx) => ctx.valid(String(value).trim()),
			false,
			Guarantee.none(),
		),
		arguments: [],
	})
	const fail = Use.from({
		type: 'fail',
		validator: new Validator<string, [], false>(() => (_value, ctx) => ctx.invalid([]), false, Guarantee.none()),
		arguments: [],
	})
	const observe = Use.from({
		type: 'observe',
		validator: new Validator<string, [], false>(
			() => (value, ctx) => {
				seen.push(value)
				return ctx.valid(String(value))
			},
			false,
			Guarantee.none(),
		),
		arguments: [],
	})
	const schema = Schema.from({
		type: 'string',
		validator: new Validator<string, [], false>(
			() => (value, ctx) => ctx.valid(String(value)),
			false,
			Guarantee.none(),
		),
		arguments: [],
		availableUses: { trim: () => trim, fail: () => fail, observe: () => observe },
	})
		.trim()
		.fail()
		.observe()

	expect(schema.validate(' hey ').valid).toBe(false)
	expect(seen).toEqual(['hey'])
	expect(await schema.validateAsync(' hey ')).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [] }) as unknown,
	})
	expect(seen).toEqual(['hey', 'hey'])
})
