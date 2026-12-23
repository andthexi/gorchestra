import { expect, expectTypeOf, it } from 'vitest'

import { Language } from '../language/index.js'
import type { ValidationResult } from '../shared.js'
import { Type } from '../type/index.js'
import { Codec } from './index.js'

it('routes explicit encodings and decodes only with the recorded codec key', () => {
	let encodeCalls = 0
	let decodeCalls = 0
	const first = new Codec({
		encode: (value: unknown) => {
			encodeCalls += 1
			return JSON.stringify(value) ?? 'undefined'
		},
		decode: (encoded: string): unknown => {
			decodeCalls += 1
			return encoded === 'undefined' ? undefined : JSON.parse(encoded)
		},
	})
	const second = new Codec({
		encode: (value: unknown) => `second:${String(value)}`,
		decode: (encoded: string): unknown => encoded.slice('second:'.length),
	})
	const text = Type.from({
		compile: (): ((value: unknown) => ValidationResult<string>) => (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Expected text'] }] },
	})
	const language = Language.from({ types: { text }, codecs: { first, second } })
	const schema = language.compile().text()

	expectTypeOf<Parameters<typeof language.encode>>().toEqualTypeOf<[value: unknown, codec: 'first' | 'second']>()
	expectTypeOf<ReturnType<typeof language.decode>>().toEqualTypeOf<unknown>()
	expect(schema.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	expect(schema.describe()).toEqual({ type: 'text' })
	expect(encodeCalls).toBe(0)
	expect(decodeCalls).toBe(0)
	expect(language.encode({ name: 'Ada' }, 'first')).toEqual({ codec: 'first', value: '{"name":"Ada"}' })
	expect(language.decode({ codec: 'first', value: '{"name":"Ada"}' })).toEqual({ name: 'Ada' })
	expect(language.encode('Ada', 'second')).toEqual({ codec: 'second', value: 'second:Ada' })
	expect(language.decode({ codec: 'second', value: 'second:Ada' })).toBe('Ada')
	expect(encodeCalls).toBe(1)
	expect(decodeCalls).toBe(1)
	expect(() => language.encode('Ada', 'missing' as never)).toThrow()
	expect(() => language.decode({ codec: 'missing', value: 'x' })).toThrow()
	expect(() => language.decode({ codec: 'first', value: 'x', extra: true })).toThrow()
	expect(encodeCalls).toBe(1)
	expect(decodeCalls).toBe(1)
})

it('propagates authored codec exceptions without wrapping them', () => {
	const thrown = new Error('codec failure')
	const codec = new Codec({
		encode: () => {
			throw thrown
		},
		decode: () => {
			throw thrown
		},
	})
	const language = Language.from({ types: {}, codecs: { codec } })

	expect(() => language.encode(null, 'codec')).toThrow(thrown)
	expect(() => language.decode({ codec: 'codec', value: 'input' })).toThrow(thrown)
})
