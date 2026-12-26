import { expect, expectTypeOf, it } from 'vitest'

import {
	Argument,
	ArgumentValue,
	Codec,
	ExecutionContext,
	Guarantee,
	Language,
	Rule,
	Schema,
	Type,
	Use,
	ValidationContext,
	ValidationError,
	Validator,
	type Acceptance,
	type ArgumentValues,
	type Metadata,
	type ProofCompiler,
	type ProofFn,
	type RuleDefinition,
	type RuleInstance,
	type Runnable,
	type SchemaDescription,
	type SchemaFactory,
	type SchemaValue,
	type TypeAuthoring,
	type UseDefinition,
	type UseFactory,
	type UseValue,
	type ValidationResult,
	type ValidatorFn,
} from './index.js'

it('exposes standalone proof authoring and both execution modes through the consumer facade', async () => {
	const minimum = Guarantee.compare((required: number) => (provided: number) => provided >= required)
	const compareMinimum = minimum.compile(10)
	expect(compareMinimum(20)).toBe(true)
	expect(compareMinimum(5)).toBe(false)
	const literal: Guarantee<ProofCompiler<[value: number], Acceptance<number>>> = Guarantee.finite((value) => [value])
	const proof: ProofFn<Acceptance<number>> = literal.compile(42)
	expect(proof((value) => value >= 10, new ExecutionContext(false))).toBe(true)
	expect(proof((value) => value >= 100, new ExecutionContext(false))).toBe(false)
	let operations = 0
	const accepts: Acceptance<number> = (value, ctx) =>
		ctx.execute(true, () => {
			operations += 1
			return Promise.resolve(value >= 10)
		})
	expect(() => proof(accepts, new ExecutionContext(false))).toThrow(/asynchronous operation/)
	expect(operations).toBe(0)
	expect(await proof(accepts, new ExecutionContext(true))).toBe(true)
	expect(operations).toBe(1)
})

it('authors Rule and Type knowledge through the public facade and binds reusable proofs', () => {
	let proofs = 0
	const constant = Rule.from<UseFactory<string, [value: string], false>>({
		arguments: [Argument.string()],
		async: false,
		compile: (value) => (_input, ctx) => ctx.valid(value),
		guarantee: Guarantee.finite((value) => {
			proofs += 1
			return [value]
		}),
	})
	const type = Type.from<TypeAuthoring<string, [value: string], false, { constant: typeof constant }>>({
		arguments: [Argument.string()],
		async: false,
		rules: { constant },
		compile: (value) => (_input, ctx) => ctx.valid(value),
		guarantee: Guarantee.finite((value) => {
			proofs += 1
			return [value]
		}),
	})
	const copy = type.metadata({ label: 'Copy' })
	const schema = copy.use('literal')('hey').constant('bye')
	expect(copy.guarantee).toBe(type.guarantee)
	expect(copy.rules.constant.guarantee).toBe(constant.guarantee)
	expect(schema.assert('ignored')).toBe('bye')
	expect(proofs).toBe(2)
	expect(copy.guarantee?.compile('hey')((value) => value === 'hey', new ExecutionContext(false))).toBe(true)
	expect(constant.guarantee?.compile('bye')((value) => value === 'bye', new ExecutionContext(false))).toBe(true)
	expect(proofs).toBe(4)
	expect('guarantee' in schema).toBe(false)
	expect('guarantee' in copy.describe()).toBe(false)
	expect(schema.describe()).toEqual({
		type: 'literal',
		arguments: ['hey'],
		uses: [{ type: 'constant', arguments: ['bye'] }],
	})
})

it('compares authored literal outputs against a required string chain through the public Language facade', async () => {
	const min = Rule.from<UseFactory<string, [minimum: number], false>>({
		arguments: [Argument.number()],
		async: false,
		compile: (minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum ? ctx.valid(value) : ctx.invalid([]),
	})
	const max = Rule.from<UseFactory<string, [maximum: number], false>>({
		arguments: [Argument.number()],
		async: false,
		compile: (maximum) => (value, ctx) =>
			typeof value === 'string' && value.length <= maximum ? ctx.valid(value) : ctx.invalid([]),
	})
	const string = Type.from<TypeAuthoring<string, [], false, { min: typeof min; max: typeof max }>>({
		arguments: [],
		async: false,
		rules: { min, max },
		compile: () => (value, ctx) => (typeof value === 'string' ? ctx.valid(value) : ctx.invalid([])),
	})
	const literal = Type.from<SchemaFactory<string, [value: string], false>>({
		arguments: [Argument.string()],
		async: false,
		compile: (expected) => (value, ctx) => (Object.is(value, expected) ? ctx.valid(expected) : ctx.invalid([])),
		guarantee: Guarantee.finite((value) => [value]),
	})
	const language = Language.from({ types: { string, literal }, codecs: {} })
	const factories = language.compile()
	const required = factories.string().min(2).max(5)
	const hey = factories.literal('hey')
	const dot = factories.literal('.')
	expect(required.guarantees(hey)).toBe(true)
	expect(required.guarantees(dot)).toBe(false)
	expect(await required.guaranteeAsync(hey)).toBe(true)
	expect(await required.guaranteeAsync(dot)).toBe(false)
	expect(await required.guaranteeAsync(language.restore(hey.describe()))).toBe(true)
	expect(await required.guaranteeAsync(language.restore(dot.describe()))).toBe(false)
	expect(required.guarantees(hey.metadata({ label: 'Copy' }))).toBe(true)
	expect('guarantee' in hey).toBe(false)
})

it('authors, executes, describes and restores a language through the consumer facade', async () => {
	const definition: RuleDefinition<UseFactory<string, [suffix: string], false>> = {
		arguments: [Argument.string()],
		async: false,
		compile: (suffix) => (value, ctx) =>
			typeof value === 'string'
				? ctx.valid(value + suffix)
				: ctx.invalid([{ path: [], messages: ['Expected text'] }]),
	}
	const append = Rule.from<UseFactory<string, [suffix: string], false>>(definition)
	const text = Type.from<TypeAuthoring<string, [], false, { append: typeof append }>>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) =>
			typeof value === 'string'
				? ctx.valid(value.trim())
				: ctx.invalid([{ path: [], messages: ['Expected text'] }]),
		rules: { append },
	})
	const wire = new Codec({ encode: (value) => `text:${String(value)}`, decode: (value) => value.slice(5) })
	const language = Language.from({ types: { text }, codecs: { wire } })
	const metadata: Metadata = { label: 'Greeting' }
	const schema = language.compile().text().append('!').metadata(metadata)
	const description: SchemaDescription = { type: 'text', uses: [{ type: 'append', arguments: ['!'] }], ...metadata }

	type ViewOnly = Pick<typeof text, 'use' | 'describe' | 'restorePipe' | 'rules'>
	expectTypeOf<
		Parameters<typeof Language.from<{ view: ViewOnly }, Record<never, never>>>[0]['types']['view']
	>().toBeNever()
	expectTypeOf<typeof append>().toMatchTypeOf<RuleInstance>()
	expectTypeOf<typeof text.rules.append>().toEqualTypeOf<typeof append>()
	expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<string>()
	expectTypeOf<typeof schema.async>().toEqualTypeOf<false>()
	expectTypeOf<Parameters<typeof append.use>>().toEqualTypeOf<[name: string]>()
	expectTypeOf<ReturnType<typeof append.use>>().toEqualTypeOf<UseFactory<string, [suffix: string], false>>()
	expect(schema).toBeInstanceOf(Schema)
	expect(schema).toBeInstanceOf(Use)
	expect(schema.assert(' hello ')).toBe('hello!')
	expect(schema.describe()).toEqual(description)
	expect(await language.restore(description).assertAsync(' hello ')).toBe('hello!')
	expect(language.decode(language.encode(schema.assert(' hello '), 'wire'))).toBe('hello!')
	expect(() => schema.assert(42)).toThrow(ValidationError)
	expect(schema.validate(42)).toMatchObject({
		valid: false,
		error: { errors: [{ path: [], messages: ['Expected text'] }] },
	})
})

it('exposes standalone binding and execution contracts without internal module imports', async () => {
	const args: ArgumentValues<[number]> = [Argument.number().value(2)]
	const validator = new Validator<number, [number], false>(
		(increment) => (value, ctx) =>
			typeof value === 'number'
				? ctx.valid(value + increment)
				: ctx.invalid([{ path: [], messages: ['Expected number'] }]),
		false,
	)
	const definition: UseDefinition<number, [number], false> = { type: 'increment', validator, arguments: args }
	const use = Use.from(definition)
	const schema = Schema.from(definition)
	const runnable: Runnable<number, false> = use
	const validate: ValidatorFn<number, false> = schema.compile()
	const result: ValidationResult<number> = validate(3, new ValidationContext(false))

	expectTypeOf<UseValue<typeof use>>().toEqualTypeOf<number>()
	expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<number>()
	expect(args[0]).toBeInstanceOf(ArgumentValue)
	expect(args[0].describe()).toBe(2)
	expect(result).toEqual({ valid: true, value: 5 })
	expect(runnable.assert(3)).toBe(5)
	expect(await schema.assertAsync(3)).toBe(5)
	expect(schema.describe()).toEqual({ type: 'increment', arguments: [2] })
})
