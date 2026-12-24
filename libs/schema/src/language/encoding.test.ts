import { expect, expectTypeOf, it } from 'vitest'

import { Codec } from '../codec/index.js'
import { Type } from '../type/index.js'
import { Language } from './index.js'
import { valid } from './test-shared.js'

it('uses native envelope parsing and registered codec routing', () => {
	const calls: string[] = []
	const codec = new Codec({
		encode: (value) => {
			calls.push('encode')
			return JSON.stringify(value) ?? ''
		},
		decode: (encoded) => {
			calls.push('decode')
			return JSON.parse(encoded) as unknown
		},
	})
	const alternate = new Codec({
		encode: (value) => {
			calls.push('alternate encode')
			return `alternate:${String(value)}`
		},
		decode: (encoded) => {
			calls.push('alternate decode')
			return encoded.slice('alternate:'.length)
		},
	})
	const language = Language.from({ types: {}, codecs: { codec, alternate } })
	expectTypeOf<Parameters<typeof language.encode>>().toEqualTypeOf<[value: unknown, codec: 'codec' | 'alternate']>()
	expectTypeOf<ReturnType<typeof language.decode>>().toEqualTypeOf<unknown>()
	const encoded = language.encode({ value: 1 }, 'codec')
	expect(calls).toEqual(['encode'])
	expect(language.decode({ ...encoded, extra: true })).toEqual({ value: 1 })
	const inherited = Object.assign(Object.create({ codec: 'codec' }), { value: '{"value":1}' }) as unknown
	expect(language.decode(inherited)).toEqual({ value: 1 })
	expect(language.encode('Ada', 'alternate')).toEqual({ codec: 'alternate', value: 'alternate:Ada' })
	expect(language.decode({ codec: 'alternate', value: 'alternate:Ada' })).toBe('Ada')
	expect(calls).toEqual(['encode', 'decode', 'decode', 'alternate encode', 'alternate decode'])
})

it('does not call codecs while describing Languages and propagates codec errors', async () => {
	const thrown = new Error('codec failure')
	let codecCalls = 0
	const codec = new Codec({
		encode: () => {
			codecCalls += 1
			throw thrown
		},
		decode: () => {
			codecCalls += 1
			throw thrown
		},
	})
	const textType = Type.from({ label: 'Text', compile: () => (value: unknown) => valid(value) })
	const language = Language.from({ types: { text: textType }, codecs: { codec } })
	expect(language.describe()).toEqual({ types: { text: { label: 'Text' } } })
	expect(codecCalls).toBe(0)
	const schema = language.compile().text()
	expect(codecCalls).toBe(0)
	expect(schema.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	expect(codecCalls).toBe(0)
	const description = schema.describe()
	expect(description).toEqual({ type: 'text' })
	expect(codecCalls).toBe(0)
	const restored = language.restore(description)
	expect(codecCalls).toBe(0)
	await expect(restored.validateAsync('Ada')).resolves.toEqual({ valid: true, value: 'Ada' })
	expect(codecCalls).toBe(0)
	expect(restored.describe()).toEqual(description)
	expect(codecCalls).toBe(0)
	expect(() => language.encode(null, 'codec')).toThrow(thrown)
	expect(codecCalls).toBe(1)
	expect(() => language.decode({ codec: 'codec', value: '' })).toThrow(thrown)
	expect(codecCalls).toBe(2)
})

it('requires registered codec keys and validates envelope fields before decoding', () => {
	let decodes = 0
	const codec = new Codec({
		encode: () => {
			throw new Error('Encoding must not run')
		},
		decode: () => {
			decodes += 1
			return null
		},
	})
	const language = Language.from({ types: {}, codecs: { codec } })

	// @ts-expect-error Codec selection is required.
	expect(() => language.encode(null)).toThrow()
	// @ts-expect-error Undefined cannot select a codec.
	expect(() => language.encode(null, undefined)).toThrow()
	// @ts-expect-error Unknown codec keys are rejected statically.
	expect(() => language.encode(null, 'missing')).toThrow()
	for (const envelope of [null, { codec: 'codec' }, { codec: 'codec', value: 1 }])
		expect(() => language.decode(envelope)).toThrow()
	expect(() => language.decode({ codec: 'missing', value: '' })).toThrow()
	expect(decodes).toBe(0)
})
