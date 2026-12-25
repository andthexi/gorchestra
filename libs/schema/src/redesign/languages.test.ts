import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from './arguments.js'
import { Codec } from './codecs.js'
import { Language } from './languages.js'
import { Rule } from './rules.js'
import { Schema, type SchemaFactory, type SchemaChain } from './schemas.js'
import { Type, type TypeAuthoring } from './types.js'
import { type ValidationPathError, type ValidationResult, type ValidatorFn } from './validators.js'

const minimum = Rule.from<SchemaFactory<string, [minimum: number, message?: string], false>>({
	label: 'Minimum length',
	arguments: [Argument.number(), Argument.optional(Argument.string())],
	async: false,
	compile: (minimum, message) => (value, ctx) =>
		typeof value === 'string' && value.length >= minimum
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [message ?? 'Too short'] }]),
})
const string = Type.from<
	TypeAuthoring<string, [maximum: number], false, { min: typeof minimum }>,
	{ min: typeof minimum }
>({
	label: 'Text',
	arguments: [Argument.number({ label: 'Maximum' })],
	async: false,
	compile: (maximum) => (value, ctx) =>
		typeof value === 'string' && value.length <= maximum
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: ['Expected short text'] }]),
	rules: { min: minimum },
})
const json = new Codec({
	encode: (value) => JSON.stringify(value),
	decode: (value): unknown => JSON.parse(value),
})

it('compiles raw Type and Rule arguments into named Schema recipes', () => {
	const language = Language.from({ types: { string }, codecs: {} })
	const s = language.compile()
	const checked = s.string(4).min(3).metadata({ label: 'Checked' })

	expectTypeOf<Parameters<typeof s.string>>().toEqualTypeOf<[maximum: number]>()
	expectTypeOf<typeof checked.async>().toEqualTypeOf<false>()
	expectTypeOf<ReturnType<typeof checked.validate>>().toEqualTypeOf<ValidationResult<string>>()
	expect(checked).toBeInstanceOf(Schema)
	expect(checked.validate('abc')).toEqual({ valid: true, value: 'abc' })
	expect(checked.validate('ab')).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [], messages: ['Too short'] }] }) as unknown,
	})
	expect(checked.describe()).toEqual({
		type: 'string',
		arguments: [4],
		rules: [{ type: 'min', arguments: [3] }],
		label: 'Checked',
	})
})

it('preserves generic list values through minimum Rules and nested authoring', async () => {
	type MinimumAuthoring = <Value extends readonly unknown[]>(
		minimum: number,
	) => Schema<Value, Record<never, never>, false>
	type ListAuthoring = <Value, Async extends boolean>(
		item: Schema<Value, Record<never, never>, Async>,
	) => SchemaChain<Value[], { min: (minimum: number) => Schema<Value[], Record<never, never>, false> }, true>
	let minimumCalls = 0
	const number = Type.from<SchemaFactory<number, [], false>, Record<never, never>>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) =>
			typeof value === 'number'
				? ctx.valid(value * 2)
				: ctx.invalid([{ path: [], messages: ['Expected number'] }]),
		rules: {},
	})
	const minimum = Rule.from<MinimumAuthoring>({
		arguments: [Argument.number()],
		async: false,
		compile: (minimum) => (value, ctx) => {
			minimumCalls += 1
			return Array.isArray(value) && value.length >= minimum
				? ctx.valid(value)
				: ctx.invalid([{ path: [], messages: ['Too few items'] }])
		},
	})
	const list = Type.from<ListAuthoring, { min: typeof minimum }>({
		arguments: [Argument.schema<unknown, boolean>()],
		async: true,
		compile:
			<Value, Async extends boolean>(
				item: Schema<Value, Record<never, never>, Async>,
			): ValidatorFn<Value[], true> =>
			async (value, ctx) => {
				if (!Array.isArray(value)) return ctx.invalid([{ path: [], messages: ['Expected list'] }])
				const results = await Promise.all(value.map((value: unknown) => ctx.run(item, value)))
				const values: Value[] = []
				const errors: ValidationPathError[] = []
				let failed = false
				for (const [index, result] of results.entries()) {
					switch (result.valid) {
						case true:
							values.push(result.value)
							break
						case false:
							failed = true
							errors.push(
								...result.error.errors.map((error) => ({
									path: [index, ...error.path],
									messages: error.messages,
								})),
							)
							break
						default:
							throw new Error('Invalid child result')
					}
				}
				return failed ? ctx.invalid(errors) : ctx.valid(values)
			},
		rules: { min: minimum.metadata({ label: 'Minimum items' }) },
	})
	const s = Language.from({ types: { number, string, list: list.metadata({ label: 'List' }) }, codecs: {} }).compile()
	const numbers = s.list(s.number()).min(2).metadata({ label: 'Numbers' })
	const text = s.list(s.string(4)).min(2)
	const nested = s.list(text).min(2)
	const input = [1, 2]

	expectTypeOf<ReturnType<typeof numbers.validateAsync>>().toEqualTypeOf<Promise<ValidationResult<number[]>>>()
	expectTypeOf<ReturnType<typeof text.validateAsync>>().toEqualTypeOf<Promise<ValidationResult<string[]>>>()
	expectTypeOf<ReturnType<typeof nested.validateAsync>>().toEqualTypeOf<Promise<ValidationResult<string[][]>>>()
	expect(await numbers.validateAsync(input)).toEqual({ valid: true, value: [2, 4] })
	expect(input).toEqual([1, 2])
	expect(await text.validateAsync(['a', 'bc'])).toEqual({ valid: true, value: ['a', 'bc'] })
	expect(
		await nested.validateAsync([
			['a', 'b'],
			['c', 'd'],
		]),
	).toEqual({
		valid: true,
		value: [
			['a', 'b'],
			['c', 'd'],
		],
	})
	expect(numbers.describe()).toEqual({
		type: 'list',
		arguments: [{ type: 'number' }],
		rules: [{ type: 'min', arguments: [2] }],
		label: 'Numbers',
	})
	expect(nested.describe().arguments).toEqual([text.describe()])
	expect(await numbers.validateAsync([1])).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [], messages: ['Too few items'] }] }) as unknown,
	})
	const calls = minimumCalls
	expect(await numbers.validateAsync(['bad', 2])).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [0], messages: ['Expected number'] }] }) as unknown,
	})
	expect(await numbers.validateAsync('bad')).toEqual({
		valid: false,
		error: expect.objectContaining({ errors: [{ path: [], messages: ['Expected list'] }] }) as unknown,
	})
	expect(minimumCalls).toBe(calls)
})

it('keeps original authoring branches and one-use methods intact across metadata copies', () => {
	const original = Language.from({ types: { string }, codecs: {} }).compile().string(4)
	const annotated = original.metadata({ description: 'Short text' })
	const first = annotated.min(2)
	const copied = first.metadata({ label: 'First' })

	expect('min' in original).toBe(true)
	expect('min' in annotated).toBe(true)
	expect('min' in first).toBe(false)
	expect('min' in copied).toBe(false)
	expect(original.describe()).toEqual({ type: 'string', arguments: [4] })
	expect(copied.describe()).toEqual({
		type: 'string',
		arguments: [4],
		rules: [{ type: 'min', arguments: [2] }],
		description: 'Short text',
		label: 'First',
	})
	expect(original.min(3).validate('abc')).toEqual({ valid: true, value: 'abc' })
})

it('defers compiler execution until authoring and does not recompile metadata copies', () => {
	let typeCalls = 0
	let ruleCalls = 0
	const check = Rule.from<SchemaFactory<string, [], false>>({
		arguments: [],
		async: false,
		compile: () => {
			ruleCalls += 1
			return (value, ctx) => ctx.valid(String(value))
		},
	})
	const text = Type.from<TypeAuthoring<string, [], false, { check: typeof check }>, { check: typeof check }>({
		arguments: [],
		async: false,
		compile: () => {
			typeCalls += 1
			return (value, ctx) => ctx.valid(String(value))
		},
		rules: { check },
	})
	const language = Language.from({ types: { text }, codecs: {} })
	const s = language.compile()
	language.describe()
	expect([typeCalls, ruleCalls]).toEqual([0, 0])
	const original = s.text()
	expect([typeCalls, ruleCalls]).toEqual([1, 0])
	const checked = original.check().metadata({ label: 'Checked' })
	expect([typeCalls, ruleCalls]).toEqual([1, 1])
	expect(checked.validate(37)).toEqual({ valid: true, value: '37' })
	expect([typeCalls, ruleCalls]).toEqual([1, 1])
})

it('preserves optional Type and Rule argument arity, including explicit undefined values', () => {
	const typeArities: number[] = []
	const ruleArities: number[] = []
	const check = Rule.from<SchemaFactory<string, [message?: string], false>>({
		arguments: [Argument.optional(Argument.string())],
		async: false,
		compile: (...args) => {
			ruleArities.push(args.length)
			return (value, ctx) => ctx.valid(String(value) + (args[0] ?? ''))
		},
	})
	const text = Type.from<
		TypeAuthoring<string, [prefix?: string], false, { check: typeof check }>,
		{ check: typeof check }
	>({
		arguments: [Argument.optional(Argument.string())],
		async: false,
		compile: (...args) => {
			typeArities.push(args.length)
			return (value, ctx) => ctx.valid((args[0] ?? '') + String(value))
		},
		rules: { check },
	})
	const s = Language.from({ types: { text }, codecs: {} }).compile()
	const omitted = s.text().check()
	const explicit = s.text(undefined).check(undefined)
	const supplied = s.text('prefix:').check(':suffix')

	expect(typeArities).toEqual([0, 1, 1])
	expect(ruleArities).toEqual([0, 1, 1])
	expect(omitted.describe()).toEqual({ type: 'text', rules: [{ type: 'check' }] })
	expect(explicit.describe()).toEqual({
		type: 'text',
		arguments: [undefined],
		rules: [{ type: 'check', arguments: [undefined] }],
	})
	expect(supplied.validate('value')).toEqual({ valid: true, value: 'prefix:value:suffix' })
})

it('promotes applied async Rules but not available async Rules', async () => {
	let calls = 0
	const later = Rule.from<SchemaFactory<string, [], true>>({
		arguments: [],
		async: true,
		compile: () => async (value, ctx) => {
			calls += 1
			return ctx.valid(String(await Promise.resolve(value)))
		},
	})
	const text = Type.from<TypeAuthoring<string, [], false, { later: typeof later }>, { later: typeof later }>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
		rules: { later },
	})
	const original = Language.from({ types: { text }, codecs: {} }).compile().text()
	const checked = original.later().metadata({ label: 'Async' })

	expectTypeOf<typeof original.async>().toEqualTypeOf<false>()
	expectTypeOf<typeof checked.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof checked.validate>().toEqualTypeOf<never>()
	expect(original.validate('value')).toEqual({ valid: true, value: 'value' })
	expect(() => Reflect.apply(checked.validate, checked, ['value'])).toThrow(/asynchronous Schema/)
	expect(calls).toBe(0)
	expect(await checked.validateAsync('value')).toEqual({ valid: true, value: 'value' })
	expect(calls).toBe(1)
})

it('describes and executes nested Schema arguments without inferring their async capability', async () => {
	let calls = 0
	const child = Type.from<TypeAuthoring<string, [], true, Record<never, never>>, Record<never, never>>({
		arguments: [],
		async: true,
		compile: () => async (value, ctx) => {
			calls += 1
			return ctx.valid(String(await Promise.resolve(value)))
		},
		rules: {},
	})
	const parent = Type.from<
		TypeAuthoring<string, [child: Schema<string, Record<never, never>, true>], false, Record<never, never>>,
		Record<never, never>
	>({
		arguments: [Argument.schema<string, true>()],
		async: false,
		compile: (child) => (value, ctx) => (value === 'skip' ? ctx.valid(value) : ctx.run(child, value)),
		rules: {},
	})
	const s = Language.from({ types: { child, parent }, codecs: {} }).compile()
	const checked = s.parent(s.child())

	expectTypeOf<typeof checked.async>().toEqualTypeOf<false>()
	expect(checked.describe()).toEqual({ type: 'parent', arguments: [{ type: 'child' }] })
	expect(checked.validate('skip')).toEqual({ valid: true, value: 'skip' })
	expect(() => checked.validate('run')).toThrow(/asynchronous child/)
	expect(calls).toBe(0)
	expect(await checked.validateAsync('run')).toEqual({ valid: true, value: 'run' })
	expect(calls).toBe(1)
})

it('composes list, record, and optional Schema argument bindings', () => {
	type Child = Schema<string, Record<never, never>, false>
	const parent = Type.from<
		TypeAuthoring<
			string,
			[children: readonly Child[], named: Record<string, Child>, optional?: Child],
			false,
			Record<never, never>
		>,
		Record<never, never>
	>({
		arguments: [
			Argument.list(Argument.schema<string>()),
			Argument.record(Argument.schema<string>()),
			Argument.optional(Argument.schema<string>()),
		],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
		rules: {},
	})
	const s = Language.from({ types: { string, parent }, codecs: {} }).compile()
	const child = s.string(4).min(3)
	const checked = s.parent([child], { named: child }, undefined)
	const recipe = { type: 'string', arguments: [4], rules: [{ type: 'min', arguments: [3] }] }

	expect(checked.describe()).toEqual({ type: 'parent', arguments: [[recipe], { named: recipe }, undefined] })
	expect(checked.validate('value')).toEqual({ valid: true, value: 'value' })
})

it.each([false, true])('preserves indeterminate Rule capability for declared async=%s', async (async) => {
	const rule = Rule.from<SchemaFactory<string, [], boolean>>({
		arguments: [],
		async,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const text = Type.from<TypeAuthoring<string, [], false, { rule: typeof rule }>, { rule: typeof rule }>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
		rules: { rule },
	})
	const checked = Language.from({ types: { text }, codecs: {} }).compile().text().rule()

	expectTypeOf<typeof checked.async>().toEqualTypeOf<boolean>()
	expectTypeOf<typeof checked.validate>().toEqualTypeOf<never>()
	expect(checked.async).toBe(async)
	if (async) expect(() => Reflect.apply(checked.validate, checked, ['value'])).toThrow(/asynchronous Schema/)
	else expect(Reflect.apply(checked.validate, checked, ['value'])).toEqual({ valid: true, value: 'value' })
	expect(await checked.validateAsync('value')).toEqual({ valid: true, value: 'value' })
})

it('binds a Type used as a Rule without applying its own available Rules', () => {
	let calls = 0
	const unapplied = Rule.from<SchemaFactory<string, [], false>>({
		arguments: [],
		async: false,
		compile: () => {
			calls += 1
			return (_value, ctx) => ctx.invalid([{ path: [], messages: ['Must not run'] }])
		},
	})
	const constraint = Type.from<
		TypeAuthoring<string, [minimum: number], false, { unapplied: typeof unapplied }>,
		{ unapplied: typeof unapplied }
	>({
		arguments: [Argument.number()],
		async: false,
		compile: (minimum) => (value, ctx) =>
			typeof value === 'string' && value.length >= minimum ? ctx.valid(value) : ctx.invalid([]),
		rules: { unapplied },
	})
	const text = Type.from<
		TypeAuthoring<string, [], false, { constraint: typeof constraint }>,
		{ constraint: typeof constraint }
	>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
		rules: { constraint },
	})
	const checked = Language.from({ types: { text }, codecs: {} }).compile().text().constraint(2)

	expect(checked.validate('value')).toEqual({ valid: true, value: 'value' })
	expect(checked.describe()).toEqual({ type: 'text', rules: [{ type: 'constraint', arguments: [2] }] })
	expect(calls).toBe(0)
})

it('describes registered definitions under their names and snapshots the Type registry', () => {
	const types = { original: string, alias: string }
	const language = Language.from({ types, codecs: {} })
	types.original = string.metadata({ label: 'Changed' })

	expect(language.describe()).toEqual({ types: { original: string.describe(), alias: string.describe() } })
	expect(language.compile().alias(4).describe()).toEqual({ type: 'alias', arguments: [4] })
})

it('encodes and decodes explicitly keyed values using typed envelopes', () => {
	const language = Language.from({ types: { string }, codecs: { json } })
	const recipe = language.compile().string(4).min(3).describe()
	const encoded = language.encode(recipe, 'json')

	expectTypeOf<typeof encoded.codec>().toEqualTypeOf<'json'>()
	expect(encoded).toEqual({ codec: 'json', value: JSON.stringify(recipe) })
	expect(language.decode(encoded)).toEqual(recipe)
})

it('passes values directly to the selected Codec and snapshots the Codec registry', () => {
	let received: unknown
	let decodedValue: string | undefined
	const codec = new Codec({
		encode: (value) => {
			received = value
			return 'encoded'
		},
		decode: (value) => {
			decodedValue = value
			return 'decoded'
		},
	})
	const codecs = { custom: codec }
	const language = Language.from({ types: { string }, codecs })
	codecs.custom = json
	const schema = language.compile().string(4)

	expect(language.encode(schema, 'custom')).toEqual({ codec: 'custom', value: 'encoded' })
	expect(received).toBe(schema)
	expect(language.decode({ codec: 'custom', value: 'encoded' })).toBe('decoded')
	expect(decodedValue).toBe('encoded')
})

it('refuses unknown and inherited Codec names before invoking callbacks', () => {
	let calls = 0
	const codec = new Codec({
		encode: () => {
			calls += 1
			return ''
		},
		decode: () => {
			calls += 1
			return undefined
		},
	})
	const language = Language.from({ types: {}, codecs: { custom: codec } })

	for (const name of ['missing', 'toString', 'constructor']) {
		expect(() => {
			Reflect.apply(language.encode.bind(language), language, ['value', name])
		}).toThrow('Unknown Codec')
		expect(() => {
			Reflect.apply(language.decode.bind(language), language, [{ codec: name, value: 'value' }])
		}).toThrow('Unknown Codec')
	}
	expect(calls).toBe(0)
})

it('propagates Codec errors unchanged without retrying', () => {
	let calls = 0
	const failure = new Error('Codec failure')
	const codec = new Codec({
		encode: () => {
			calls += 1
			throw failure
		},
		decode: () => {
			calls += 1
			throw failure
		},
	})
	const language = Language.from({ types: {}, codecs: { custom: codec } })

	expect(() => language.encode('value', 'custom')).toThrow(failure)
	expect(() => language.decode({ codec: 'custom', value: 'value' })).toThrow(failure)
	expect(calls).toBe(2)
})

it('supports empty registries and rejects unknown restoration Types', () => {
	const language = Language.from({ types: {}, codecs: {} })

	expect(language.compile()).toEqual({})
	expect(language.describe()).toEqual({ types: {} })
	expect(() => language.restore({ type: 'missing' })).toThrow(PipeError)
})
