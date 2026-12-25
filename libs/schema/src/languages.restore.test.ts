import { expect, it } from 'vitest'

import { MaybeList, MaybeSchema, MaybeString } from './arguments.fixtures.test.js'
import { Argument } from './arguments.js'
import { Codec } from './codecs.js'
import { Language } from './languages.js'
import { Rule } from './rules.js'
import { Schema, type SchemaDescription, type SchemaFactory } from './schemas.js'
import { Type, type TypeAuthoring } from './types.js'
import { type UseFactory } from './uses.js'
import { assertPipe } from './utils.js'
import { ValidationError } from './validators.js'

const append = Rule.from<UseFactory<string, [suffix: string], false>>({
	arguments: [Argument.string()],
	async: false,
	compile: (suffix) => (value, ctx) => ctx.valid(String(value) + suffix),
})
const upper = Rule.from<UseFactory<string, [], false>>({
	arguments: [],
	async: false,
	compile: () => (value, ctx) => ctx.valid(String(value).toUpperCase()),
})
const replace = Rule.from<UseFactory<string, [child: Schema<unknown, Record<never, never>, boolean>], false>>({
	arguments: [Argument.schema<unknown, boolean>()],
	async: false,
	compile: (child) => (_value, ctx) => ctx.valid(child.describe().type),
})
const text = Type.from<
	TypeAuthoring<
		string,
		[prefix?: string],
		false,
		{ append: typeof append; upper: typeof upper; replace: typeof replace }
	>,
	{ append: typeof append; upper: typeof upper; replace: typeof replace }
>({
	arguments: [new MaybeString()],
	async: false,
	compile:
		(prefix = '') =>
		(value, ctx) =>
			ctx.valid(prefix + String(value)),
	rules: { append, upper, replace },
})
const number = Type.from<SchemaFactory<number, [], false>>({
	arguments: [],
	async: false,
	compile: () => (value, ctx) => ctx.valid(Number(value)),
})
const language = Language.from({ types: { text, number }, codecs: {} })

it('restores Type arguments, ordered one-use Rules, and instance metadata', async () => {
	const original = language
		.compile()
		.text('prefix:')
		.append('a')
		.upper()
		.metadata({ label: 'Restored', description: 'Ordered' })
	const recipe = original.describe()
	const restored = language.restore(recipe)

	expect(restored).toBeInstanceOf(Schema)
	expect(restored).not.toBe(original)
	expect(restored.async).toBe(false)
	expect(restored.describe()).toStrictEqual(recipe)
	expect('append' in restored).toBe(false)
	expect('upper' in restored).toBe(false)
	expect('replace' in restored).toBe(true)
	expect(await restored.validateAsync('x')).toEqual({ valid: true, value: 'PREFIX:XA' })
	const reversed = language.restore({
		type: 'text',
		uses: [{ type: 'upper' }, { type: 'append', arguments: ['a'] }],
	})
	expect(await reversed.validateAsync('x')).toEqual({ valid: true, value: 'Xa' })
	const labeled = language.restore({
		type: 'text',
		uses: [{ type: 'append', arguments: ['!'], label: 'Rule', description: 'Application' }],
		label: 'Parent',
		description: 'Root',
	})
	expect(labeled.describe()).toStrictEqual({
		type: 'text',
		uses: [{ type: 'append', arguments: ['!'], label: 'Rule', description: 'Application' }],
		label: 'Parent',
		description: 'Root',
	})
})

it('preserves omitted arguments versus explicitly supplied undefined', () => {
	const s = language.compile()
	const omitted = s.text().describe()
	const explicit = s.text(undefined).describe()

	expect(language.restore(omitted).describe()).toStrictEqual(omitted)
	expect(language.restore(explicit).describe()).toStrictEqual(explicit)
	expect(language.restore(explicit).describe().arguments).toHaveLength(1)
	expect(language.restore({ type: 'number' }).describe()).toStrictEqual({ type: 'number' })
})

it('recursively restores nested Schema arguments without promoting capability or running validators', async () => {
	let executions = 0
	const asyncText = Type.from<SchemaFactory<string, [], true>>({
		arguments: [],
		async: true,
		compile: () => async (value, ctx) => {
			executions += 1
			return ctx.valid(String(await Promise.resolve(value)))
		},
	})
	type Items = readonly Record<string, Schema<unknown, Record<never, never>, boolean> | undefined>[] | undefined
	const compound = Type.from<SchemaFactory<unknown, [items?: Items], false>>({
		arguments: [new MaybeList(Argument.record(new MaybeSchema<unknown, boolean>(true)))],
		async: false,
		compile: (items) => (value, ctx) => ctx.valid({ items, value }),
	})
	const nestedLanguage = Language.from({ types: { text, number, asyncText, compound }, codecs: {} })
	const s = nestedLanguage.compile()
	const child = s.asyncText().metadata({ label: 'Nested' })
	const original = s.compound([{ present: child, missing: undefined }]).metadata({ description: 'Compound' })
	const recipe = original.describe()
	const restored = nestedLanguage.restore({
		...recipe,
		arguments: [[{ present: child.describe(), missing: undefined }]],
	})

	expect(restored.describe()).toStrictEqual(recipe)
	expect(restored.async).toBe(false)
	expect(executions).toBe(0)
	const result = await restored.validateAsync('input')
	expect(result.valid).toBe(true)
	if (!result.valid) throw new Error('Expected valid compound')
	const output = result.value as {
		items: Record<string, Schema<unknown, Record<never, never>, boolean> | undefined>[]
		value: string
	}
	expect(output.items[0]?.present).toBeInstanceOf(Schema)
	expect(output.items[0]?.present?.async).toBe(true)
	expect(output.items[0]).toHaveProperty('missing', undefined)
	expect(executions).toBe(0)
})

it('restores Schema arguments supplied to Rules', async () => {
	const child = language.compile().number().metadata({ label: 'Child' })
	const original = language.compile().text().replace(child)
	const restored = language.restore({
		type: 'text',
		arguments: [],
		uses: [{ type: 'replace', arguments: [child.describe()] }],
	})

	expect(restored.describe()).toStrictEqual(original.describe())
	expect(restored.async).toBe(false)
	expect(await restored.validateAsync('ignored')).toEqual({ valid: true, value: 'number' })
})

it('restores a Schema used as a use with its nested uses', async () => {
	const upper = Rule.from<UseFactory<string, [], false>>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value).toUpperCase()),
	})
	const child = Type.from<TypeAuthoring<string, [], false, { upper: typeof upper }>, { upper: typeof upper }>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
		rules: { upper },
	})
	const parent = Type.from<TypeAuthoring<string, [], false, { child: typeof child }>, { child: typeof child }>({
		arguments: [],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
		rules: { child },
	})
	const nested = child.use('child')().upper().metadata({ label: 'Child' })
	const original = parent.use('parent')().chain('child', nested)
	const nestedLanguage = Language.from({ types: { parent }, codecs: {} })
	const restored = nestedLanguage.restore(original.describe())

	expect(restored.describe()).toEqual({
		type: 'parent',
		uses: [{ type: 'child', label: 'Child', uses: [{ type: 'upper' }] }],
	})
	expect(await restored.validateAsync('value')).toEqual({ valid: true, value: 'VALUE' })
})

it('preflights Rule names and restored arguments before compiling the owning Type', () => {
	let compilations = 0,
		executions = 0
	const counted = Type.from<
		TypeAuthoring<string, [], false, { append: typeof append; upper: typeof upper }>,
		{ append: typeof append; upper: typeof upper }
	>({
		arguments: [],
		async: false,
		compile: () => {
			compilations += 1
			return (value, ctx) => {
				executions += 1
				return ctx.valid(String(value))
			}
		},
		rules: { append, upper },
	})
	const countedLanguage = Language.from({ types: { counted }, codecs: {} })

	expect(() => countedLanguage.restore({ type: 'counted', uses: [{ type: 'unknown' }] })).toThrow(ValidationError)
	expect(() => countedLanguage.restore({ type: 'counted', uses: [{ type: 'upper' }, { type: 'upper' }] })).toThrow(
		ValidationError,
	)
	expect(() => countedLanguage.restore({ type: 'counted', uses: [{ type: 'append' }] })).toThrow(
		expect.objectContaining({
			errors: expect.arrayContaining([
				expect.objectContaining({ messages: ['Missing required Rule arguments'] }),
			]) as unknown,
		}),
	)
	expect(() => countedLanguage.restore({ type: 'counted', uses: [{ type: 'append', arguments: [3] }] })).toThrow(
		ValidationError,
	)
	expect(() => countedLanguage.restore({ type: 'counted', arguments: [3] })).toThrow(
		expect.objectContaining({
			errors: expect.arrayContaining([
				expect.objectContaining({ messages: ['Too many Rule arguments'] }),
			]) as unknown,
		}),
	)
	expect(compilations).toBe(0)
	const restored = countedLanguage.restore({ type: 'counted', uses: [{ type: 'append', arguments: ['!'] }] })
	expect(restored).toBeInstanceOf(Schema)
	expect(compilations).toBe(1)
	expect(executions).toBe(0)
})

it.each(['missing', 'toString', 'constructor', '__proto__'])('rejects unregistered Type names: %s', (type) => {
	expect(() => language.restore({ type, arguments: [] })).toThrow(ValidationError)
})

it.each(['missing', 'toString', 'constructor', '__proto__'])('rejects unregistered Rule names: %s', (type) => {
	expect(() => language.restore({ type: 'text', arguments: [], uses: [{ type, arguments: [] }] })).toThrow(
		ValidationError,
	)
})

it.each([
	null,
	[],
	'{"type":"text"}',
	{},
	{ type: 3 },
	{ type: 'text', arguments: {} },
	{ type: 'text', arguments: [], uses: {} },
	{ type: 'text', arguments: [], uses: [null] },
	{ type: 'text', arguments: [], label: 3 },
	{ type: 'text', arguments: [], description: false },
])('rejects malformed recipes at the recipe pipe boundary: %j', (recipe) => {
	expect(() => assertPipe(text.restorePipe('text', language), recipe)).toThrow(ValidationError)
})

it('preserves nested description and restoration diagnostics as Schema errors', () => {
	const argument = Argument.list(Argument.record(Argument.number()))
	const malformed = [{ child: 'bad' }] as unknown as readonly Record<string, number>[]
	for (const operation of [() => argument.value(malformed).describe(), () => argument.restore(malformed, language)]) {
		expect(operation).toThrow(ValidationError)
		expect(operation).toThrow(
			expect.objectContaining({
				errors: [
					{
						path: ['0', 'child'],
						messages: expect.arrayContaining([expect.stringContaining('number')]) as unknown,
					},
				],
			}),
		)
	}
})

it('retains supplied argument indexes and child paths without invoking the compiler', () => {
	let compilations = 0
	const indexed = Type.from<
		SchemaFactory<string, [text: string, count: number, entries: readonly Record<string, number>[]], false>
	>({
		arguments: [Argument.string(), Argument.number(), Argument.list(Argument.record(Argument.number()))],
		async: false,
		compile: () => {
			compilations += 1
			return (value, ctx) => ctx.valid(String(value))
		},
	})
	const indexedLanguage = Language.from({ types: { indexed }, codecs: {} })
	for (const { arguments: args, path, message } of [
		{ arguments: [3, 2, []], path: ['arguments', '0'], message: 'string' },
		{ arguments: ['ok', 'bad', []], path: ['arguments', '1'], message: 'number' },
		{ arguments: ['ok', 2, [{ child: 'bad' }]], path: ['arguments', '2', '0', 'child'], message: 'number' },
	]) {
		const restore = () => indexedLanguage.restore({ type: 'indexed', arguments: args })
		expect(restore).toThrow(ValidationError)
		expect(restore).toThrow(
			expect.objectContaining({
				errors: [{ path, messages: expect.arrayContaining([expect.stringContaining(message)]) as unknown }],
			}),
		)
	}
	expect(compilations).toBe(0)
})

it('strips undeclared recipe fields without using them as capabilities', () => {
	const recipe = {
		type: 'text',
		arguments: [],
		async: true,
		uses: [{ type: 'upper', arguments: [], async: true }],
	}
	const restored = language.restore(recipe)

	expect(restored.async).toBe(false)
	expect(restored.describe()).toStrictEqual({ type: 'text', uses: [{ type: 'upper' }] })
})

it('does not mutate or consume the supplied recipe', () => {
	const arguments_ = ['prefix:']
	const ruleArguments = ['!']
	const use = { type: 'append', arguments: ruleArguments }
	const uses = [use]
	const recipe: SchemaDescription = { type: 'text', arguments: arguments_, uses, label: 'Immutable' }
	Object.freeze(arguments_)
	Object.freeze(ruleArguments)
	Object.freeze(use)
	Object.freeze(uses)
	Object.freeze(recipe)
	const first = language.restore(recipe)
	const second = language.restore(recipe)

	expect(first).not.toBe(second)
	expect(first.describe()).toStrictEqual(recipe)
	expect(second.describe()).toStrictEqual(recipe)
})

it('wraps compiler failures as ValidationError without retrying', () => {
	const failure = new Error('Compiler failed')
	let calls = 0
	const broken = Type.from<SchemaFactory<string, [], false>>({
		arguments: [],
		async: false,
		compile: () => {
			calls += 1
			throw failure
		},
	})
	const brokenLanguage = Language.from({ types: { broken }, codecs: {} })

	expect(() => brokenLanguage.restore({ type: 'broken', arguments: [] })).toThrow(
		expect.objectContaining({
			errors: expect.arrayContaining([expect.objectContaining({ messages: [failure.message] })]) as unknown,
		}),
	)
	expect(calls).toBe(1)
})

it('wraps applied Rule compiler failures as ValidationError without retrying', () => {
	const failure = new Error('Rule compiler failed')
	let calls = 0
	const broken = Rule.from<UseFactory<string, [], false>>({
		arguments: [],
		async: false,
		compile: () => {
			calls += 1
			throw failure
		},
	})
	const withBroken = Type.from<
		TypeAuthoring<string, [], false, { broken: typeof broken }>,
		{ broken: typeof broken }
	>({ arguments: [], async: false, compile: () => (value, ctx) => ctx.valid(String(value)), rules: { broken } })
	const brokenLanguage = Language.from({ types: { text: withBroken }, codecs: {} })

	expect(() =>
		brokenLanguage.restore({ type: 'text', arguments: [], uses: [{ type: 'broken', arguments: [] }] }),
	).toThrow(
		expect.objectContaining({
			errors: expect.arrayContaining([expect.objectContaining({ messages: [failure.message] })]) as unknown,
		}),
	)
	expect(calls).toBe(1)
})

it('does not implicitly encode or decode recipes', () => {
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
	const encodedLanguage = Language.from({ types: { text }, codecs: { codec } })

	expect(encodedLanguage.restore({ type: 'text', arguments: [] })).toBeInstanceOf(Schema)
	expect(() =>
		assertPipe(text.restorePipe('text', encodedLanguage), { codec: 'codec', value: '{"type":"text"}' }),
	).toThrow(ValidationError)
	expect(calls).toBe(0)
})
