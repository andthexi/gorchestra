import { v } from 'valleyed'
import type { Pipe } from 'valleyed'

import { Argument } from './arguments.js'
import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import { Rule } from './rules.js'
import type { SchemaChain, SchemaFactory } from './schemas.js'
import { Type } from './types.js'
import type { TypeAuthoring } from './types.js'
import type { ValidationResult, ValidatorFn } from './validators.js'

function pipeValidator<Value>(pipe: Pipe<Value, Value>): ValidatorFn<Value, false> {
	return (value, ctx) => {
		const result = v.validate(pipe, value)
		switch (result.valid) {
			case true:
				return ctx.valid(result.value)
			case false:
				return ctx.invalid([{ path: [], messages: result.error.messages.map((error) => error.message) }])
			default:
				throw new Error('Invalid pipe validation result')
		}
	}
}

const minimum = Rule.from<SchemaFactory<number, [minimum: number], false>>({
	label: 'Minimum',
	arguments: [Argument.number()],
	async: false,
	compile: (bound) => pipeValidator(v.number().pipe(v.gte(bound))),
})

const maximum = Rule.from<SchemaFactory<number, [maximum: number], false>>({
	label: 'Maximum',
	arguments: [Argument.number()],
	async: false,
	compile: (bound) => pipeValidator(v.number().pipe(v.lte(bound))),
})

type NumberRules = { min: typeof minimum; max: typeof maximum }
type NumberAuthoring = TypeAuthoring<number, [], false, NumberRules>

const number = Type.from<NumberAuthoring>({
	label: 'Number',
	arguments: [],
	async: false,
	compile: () => pipeValidator(v.number()),
	rules: { min: minimum, max: maximum },
})

const minimumLength = Rule.from<SchemaFactory<string, [minimum: number], false>>({
	arguments: [Argument.number()],
	async: false,
	compile: (minimum) => pipeValidator(v.string().pipe(v.min(minimum))),
})

const maximumLength = Rule.from<SchemaFactory<string, [maximum: number], false>>({
	arguments: [Argument.number()],
	async: false,
	compile: (maximum) => pipeValidator(v.string().pipe(v.max(maximum))),
})

type StringRules = { min: typeof minimumLength; max: typeof maximumLength }
type StringAuthoring = TypeAuthoring<string, [], false, StringRules>

const stringType = Type.from<StringAuthoring>({
	arguments: [],
	async: false,
	compile: () => pipeValidator(v.string()),
	rules: { min: minimumLength, max: maximumLength },
})

const constant = Type.from<SchemaFactory<number, [value: number], false>>({
	label: 'Constant producer',
	arguments: [Argument.number()],
	async: false,
	compile: (value) => (_input, ctx) => ctx.valid(value),
	guarantee: Guarantee.finite((value) => [value]),
})

class LiteralValueArgument extends Argument<unknown, unknown> {
	protected constructor() {
		super({
			type: 'literal-value',
			optional: false,
			metadata: {},
			kind: { type: 'primitive' },
			describe: (value) => value,
			restore: (value) => value,
		})
	}

	static from(): LiteralValueArgument {
		return new LiteralValueArgument()
	}
}

type LiteralAuthoring = <const Value>(literal: Value) => SchemaChain<Value, Record<never, never>, false>

const literal = Type.from<LiteralAuthoring>({
	label: 'Literal',
	arguments: [LiteralValueArgument.from()],
	async: false,
	compile: (expected) => {
		const matches = pipeValidator(v.is(true, 'Expected the literal value'))
		return (value, ctx) =>
			ctx.map(matches(Object.is(value, expected), ctx), (result) => {
				switch (result.valid) {
					case true:
						return ctx.valid(value)
					case false:
						return result
					default:
						throw new Error('Invalid literal validation result')
				}
			})
	},
	guarantee: Guarantee.finite((value) => [value]),
})

async function runExample(value: number) {
	const lower = 10
	const upper = 100
	const required = number.use('number')().min(lower).max(upper).metadata({ label: 'Required range' })
	const provided = constant.use('constant')(value).metadata({ label: 'Provided constant' })
	const guaranteed = required.guarantees(provided)

	const produced = await provided.validateAsync('ignored input')
	if (!produced.valid) throw produced.error
	const consumed = await required.validateAsync(produced.value)
	return {
		guaranteed,
		produced,
		consumed,
		required: required.describe(),
		provided: provided.describe(),
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest

	it('guarantees string().min(2).max(5) for literal("hey") but not literal(".")', () => {
		const string = stringType.use('string')
		const makeLiteral = literal.use('literal')
		const required = string().min(2).max(5)
		const hey = makeLiteral('hey')
		const dot = makeLiteral('.')
		expect(required.guarantees(hey)).toBe(true)
		expect(required.guarantees(dot)).toBe(false)
		expect(hey.validate('hey')).toEqual({ valid: true, value: 'hey' })
		expect(dot.validate('.')).toEqual({ valid: true, value: '.' })
		expect(required.validate(hey.assert('hey'))).toEqual({ valid: true, value: 'hey' })
		expect(required.validate(dot.assert('.')).valid).toBe(false)
		expect(required.validate('hi').valid).toBe(true)
		expect(required.validate('hello').valid).toBe(true)
		expect(required.validate('longer').valid).toBe(false)
		expect(required.describe()).toEqual({
			type: 'string',
			uses: [
				{ type: 'min', arguments: [2] },
				{ type: 'max', arguments: [5] },
			],
		})
		expect(hey.describe()).toEqual({ type: 'literal', arguments: ['hey'] })
		expect(dot.describe()).toEqual({ type: 'literal', arguments: ['.'] })
	})

	it('validates only an exactly matching numeric literal and retains its literal output type', () => {
		const schema = literal.use('literal')(42)

		expectTypeOf<typeof schema>().toEqualTypeOf<SchemaChain<42, Record<never, never>, false>>()
		expect(schema.validate(42)).toEqual({ valid: true, value: 42 })
		expect(schema.validate(5).valid).toBe(false)
		expect(schema.validate('42').valid).toBe(false)
		expect(schema.validate(null).valid).toBe(false)
		expect(schema.describe()).toEqual({ type: 'literal', arguments: [42] })
	})

	it.each([
		{ name: 'undefined', value: undefined },
		{ name: 'null', value: null },
		{ name: 'true', value: true },
		{ name: 'false', value: false },
		{ name: 'number', value: 42 },
		{ name: 'string', value: 'hello' },
		{ name: 'bigint', value: 42n },
		{ name: 'symbol', value: Symbol('literal') },
		{ name: 'object', value: { value: 42 } },
		{ name: 'array', value: [42] },
		{ name: 'function', value: () => 42 },
		{ name: 'date', value: new Date('2026-12-22T17:00:00Z') },
		{ name: 'map', value: new Map([['value', 42]]) },
		{ name: 'promise', value: Promise.resolve(42) },
	])('supports $name literal values without changing their identity', ({ value }) => {
		const schema = literal.use('literal')(value)
		const result = schema.validate(value)
		const proof = literal.guarantee?.compile(value)

		if (!result.valid) throw result.error
		if (!proof) throw new Error('Expected a literal proof')
		expect(result.value).toBe(value)
		expect(schema.guarantees(schema)).toBe(true)
		expect(literal.use('literal')({}).guarantees(schema)).toBe(false)
		expect(schema.validate({}).valid).toBe(false)
		expect(schema.describe().arguments?.[0]).toBe(value)
		expect(proof((candidate) => Object.is(candidate, value), new ExecutionContext(false))).toBe(true)
		expect(proof(() => false, new ExecutionContext(false))).toBe(false)
	})

	it('preserves nonnumeric literal output types', () => {
		const author = literal.use('literal')
		const text = author('hello')
		const truth = author(true)
		const integer = author(42n)
		const empty = author(null)
		const missing = author(undefined)

		expectTypeOf<typeof text>().toEqualTypeOf<SchemaChain<'hello', Record<never, never>, false>>()
		expectTypeOf<typeof truth>().toEqualTypeOf<SchemaChain<true, Record<never, never>, false>>()
		expectTypeOf<typeof integer>().toEqualTypeOf<SchemaChain<42n, Record<never, never>, false>>()
		expectTypeOf<typeof empty>().toEqualTypeOf<SchemaChain<null, Record<never, never>, false>>()
		expectTypeOf<typeof missing>().toEqualTypeOf<SchemaChain<undefined, Record<never, never>, false>>()
		expect(text.validate('hello').valid).toBe(true)
		expect(truth.validate(true).valid).toBe(true)
		expect(integer.validate(42n).valid).toBe(true)
		expect(empty.validate(null).valid).toBe(true)
		expect(missing.validate(undefined).valid).toBe(true)
	})

	it('matches object and function literals by reference rather than structural equality', () => {
		const value = { value: 42 }
		const callback = () => 42
		const author = literal.use('literal')
		const object = author(value)
		const fn = author(callback)

		expectTypeOf<typeof object>().toEqualTypeOf<SchemaChain<typeof value, Record<never, never>, false>>()
		expectTypeOf<typeof fn>().toEqualTypeOf<SchemaChain<typeof callback, Record<never, never>, false>>()
		expect(object.validate(value).valid).toBe(true)
		expect(object.validate({ value: 42 }).valid).toBe(false)
		expect(fn.validate(callback).valid).toBe(true)
		expect(fn.validate(() => 42).valid).toBe(false)
	})

	it('accepts a PipeError object as literal data instead of treating it as a validation failure', () => {
		const failure = v.validate(v.number(), 'not a number')
		if (failure.valid) throw new Error('Expected a PipeError fixture')
		const schema = literal.use('literal')(failure.error)
		const result = schema.validate(failure.error)

		if (!result.valid) throw result.error
		expect(result.value).toBe(failure.error)
		expect(schema.describe().arguments?.[0]).toBe(failure.error)
		expect(
			literal.guarantee?.compile(failure.error)?.(
				(value) => value === failure.error,
				new ExecutionContext(false),
			),
		).toBe(true)
	})

	it('keeps literal validation exact for NaN and signed zero', () => {
		const author = literal.use('literal')

		expect(author(Number.NaN).validate(Number.NaN)).toEqual({ valid: true, value: Number.NaN })
		expect(author(0).validate(0)).toEqual({ valid: true, value: 0 })
		expect(author(-0).validate(-0)).toEqual({ valid: true, value: -0 })
		expect(author(0).validate(-0).valid).toBe(false)
		expect(author(-0).validate(0).valid).toBe(false)
	})

	it('checks a literal singleton domain through the complete required Schema', () => {
		const required = number.use('number')().min(10).max(100)
		const provide = literal.use('literal')

		expect(required.guarantees(provide(42))).toBe(true)
		expect(required.guarantees(provide(5))).toBe(false)
		expect(required.guarantees(provide(150))).toBe(false)
	})

	it('preserves literal authoring and finite proof ownership through metadata copies', () => {
		const copy = literal.metadata({ description: 'Exactly one value' })
		const schema = copy.use('literal')(42)

		expectTypeOf<typeof schema>().toEqualTypeOf<SchemaChain<42, Record<never, never>, false>>()
		expect(copy.guarantee).toBe(literal.guarantee)
		expect(copy.guarantee?.compile(42)?.((value) => value === 42, new ExecutionContext(false))).toBe(true)
		expect(copy.guarantee?.compile(42)?.((value) => value === 5, new ExecutionContext(false))).toBe(false)
		expect(schema.validate(42)).toEqual({ valid: true, value: 42 })
		expect(copy.describe()).not.toHaveProperty('guarantee')
	})

	it('connects a constant-producing Type to the required range through the public guarantees entrypoint', async () => {
		const result = await runExample(42)

		expect(result.guaranteed).toBe(true)
		expect(result.produced).toEqual({ valid: true, value: 42 })
		expect(result.consumed).toEqual({ valid: true, value: 42 })
		expect(result.required).toEqual({
			type: 'number',
			label: 'Required range',
			uses: [
				{ type: 'min', arguments: [10] },
				{ type: 'max', arguments: [100] },
			],
		})
		expect(result.provided).toEqual({ type: 'constant', arguments: [42], label: 'Provided constant' })
		expect(number.rules.min).toBe(minimum)
		expect(number.rules.max).toBe(maximum)
		expect(
			number
				.use('number')()
				.max(100)
				.min(10)
				.describe()
				.uses?.map((use) => use.type),
		).toEqual(['max', 'min'])
		expectTypeOf(number.use('number')().validate(42)).toEqualTypeOf<ValidationResult<number>>()
	})

	it.each([5, 150])('does not prove a constant output outside the required range: %s', async (value) => {
		const result = await runExample(value)
		expect(result.guaranteed).toBe(false)
		expect(result.produced).toEqual({ valid: true, value })
		expect(result.consumed.valid).toBe(false)
	})

	it('preserves Type and Rule guarantees through metadata copies without treating them as recipe data', () => {
		const copiedType = number.metadata({ description: 'Annotated' })
		const copiedRule = maximum.metadata({ description: 'Annotated' })

		expect(copiedType).toBeInstanceOf(Rule)
		expect(copiedType.guarantee).toBe(number.guarantee)
		expect(copiedType.rules.min).toBe(minimum)
		expect(copiedType.guarantee?.compile()).toBeUndefined()
		expect(copiedRule.guarantee).toBeUndefined()
		const copiedConstant = constant.metadata({ description: 'Annotated provider' })
		const required = copiedType.use('number')().min(10).max(100)
		const provided = copiedConstant.use('constant')(42)
		expect(copiedConstant.guarantee).toBe(constant.guarantee)
		expect(required.guarantees(provided)).toBe(true)
		expect(copiedType.describe()).not.toHaveProperty('guarantee')
		expect(copiedRule.describe()).not.toHaveProperty('guarantee')
		expect(copiedConstant.describe()).not.toHaveProperty('guarantee')
	})
}
