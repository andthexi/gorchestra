import { expect, expectTypeOf, it } from 'vitest'

import { MaybeString } from './arguments.fixtures.test.js'
import { Argument } from './arguments.js'
import { Codec } from './codecs.js'
import { Guarantee } from './guarantees.js'
import { Language } from './languages.js'
import { Rule } from './rules.js'
import type { Schema, SchemaFactory, SchemaValue } from './schemas.js'
import { Type } from './types.js'
import type { TypeAuthoring } from './types.js'
import type { UseFactory } from './uses.js'
import { ValidationError } from './validators.js'

const minimum = Rule.from<UseFactory<string, [minimum: number, message?: string], false>>({
	guarantee: Guarantee.none(),
	label: 'Minimum length',
	arguments: [Argument.number(), new MaybeString()],
	async: false,
	compile: (minimum, message) => (value, ctx) =>
		typeof value === 'string' && value.length >= minimum
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: [message ?? 'Too short'] }]),
})
const string = Type.from<TypeAuthoring<string, [maximum: number], false, { min: typeof minimum }>>({
	guarantee: Guarantee.none(),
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

it('compiles named Type factories with their complete argument signatures', () => {
	const language = Language.from({ types: { string }, codecs: {} })
	const s = language.compile()
	expect(Object.keys(s)).toEqual(['string'])
	expectTypeOf<Parameters<typeof s.string>>().toEqualTypeOf<[maximum: number]>()
	expect(s.string(4).describe()).toEqual({ type: 'string', arguments: [4] })
})

it('forwards generic Type authoring without erasing child-dependent values', () => {
	type Delegate = <Value>(
		child: Schema<Value, Record<never, never>, false>,
	) => Schema<Value, Record<never, never>, false>
	const delegate = Type.from<Delegate>({
		guarantee: Guarantee.none(),
		arguments: [Argument.schema()],
		async: false,
		compile: (child) => (value, ctx) => ctx.run(child, value),
	})
	const numeric = Type.from<SchemaFactory<number, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => (_value, ctx) => ctx.valid(42),
	}).use('numeric')()
	const s = Language.from({ types: { delegate }, codecs: {} }).compile()
	const schema = s.delegate(numeric)
	expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<number>()
	expect(schema.describe()).toEqual({ type: 'delegate', arguments: [{ type: 'numeric' }] })
})

it('defers compiler execution until authoring and does not recompile metadata copies', () => {
	let typeCalls = 0
	let ruleCalls = 0
	const check = Rule.from<UseFactory<string, [], false>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => {
			ruleCalls += 1
			return (value, ctx) => ctx.valid(String(value))
		},
	})
	const text = Type.from<TypeAuthoring<string, [], false, { check: typeof check }>>({
		guarantee: Guarantee.none(),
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

it('describes registered definitions under their names and snapshots the Type registry', () => {
	const types = { original: string, alias: string }
	const language = Language.from({ types, codecs: {} })
	types.original = string.metadata({ label: 'Changed' })

	expect(language.describe()).toEqual({ types: { original: string.describe(), alias: string.describe() } })
	expect(language.compile().alias(4).describe()).toEqual({ type: 'alias', arguments: [4] })
})

it('routes selected Codec callbacks into explicitly keyed envelopes', () => {
	const wire = new Codec({ encode: (value) => String(value), decode: (value) => value })
	const language = Language.from({ types: {}, codecs: { wire } })
	const encoded = language.encode('value', 'wire')
	expectTypeOf<typeof encoded.codec>().toEqualTypeOf<'wire'>()
	expect(encoded).toEqual({ codec: 'wire', value: 'value' })
	expect(language.decode(encoded)).toBe('value')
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
	expect(() => language.restore({ type: 'missing' })).toThrow(ValidationError)
})
