import { expect, it } from 'vitest'

import { Codec } from '../codec/index.js'
import { Type } from '../type/index.js'
import { Language } from './index.js'

it('describes the registered catalog without encoding or decoding it', () => {
	let calls = 0
	const codec = new Codec({
		encode: () => {
			calls += 1
			return ''
		},
		decode: () => {
			calls += 1
			return null
		},
	})
	const text = Type.from({ label: 'Text', compile: () => (value) => ({ valid: true, value }) })
	const language = Language.from({ types: { text }, codecs: { codec } })
	expect(language.describe()).toEqual({ types: { text: { label: 'Text' } } })
	expect(calls).toBe(0)
})

it('refuses inherited or incomplete encoding fields before invoking any decoder', () => {
	let calls = 0
	const codec = new Codec({
		encode: () => '',
		decode: () => {
			calls += 1
			return null
		},
	})
	const language = Language.from({ types: {}, codecs: { codec } })
	for (const envelope of [
		Object.create({ codec: 'codec', value: '' }) as unknown,
		Object.assign(Object.create({ codec: 'codec' }) as object, { value: '' }),
		{ codec: 'codec' },
		{ value: '' },
		{ codec: undefined, value: '' },
	])
		expect(() => language.decode(envelope)).toThrow()
	expect(calls).toBe(0)
})

it('requires an explicit registered encoding key without fallback', () => {
	let calls = 0
	const codec = new Codec({
		encode: () => {
			calls += 1
			return ''
		},
		decode: () => null,
	})
	const language = Language.from({ types: {}, codecs: { codec } })
	// @ts-expect-error Codec selection is required.
	expect(() => language.encode(null)).toThrow()
	// @ts-expect-error Undefined cannot select a codec.
	expect(() => language.encode(null, undefined)).toThrow()
	// @ts-expect-error Unknown codec keys are rejected statically.
	expect(() => language.encode(null, 'missing')).toThrow()
	expect(calls).toBe(0)
})
