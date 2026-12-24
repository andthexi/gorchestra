import { expect, it } from 'vitest'

import { Codec } from './index.js'

it('retains the supplied encode and decode callbacks', () => {
	const encode = (value: unknown): string => JSON.stringify(value) ?? 'undefined'
	const decode = (encoded: string): unknown => (encoded === 'undefined' ? undefined : JSON.parse(encoded))
	const codec = new Codec({ encode, decode })

	expect(codec.encode).toBe(encode)
	expect(codec.decode).toBe(decode)
	expect(codec.encode({ name: 'Ada' })).toBe('{"name":"Ada"}')
	expect(codec.decode('{"name":"Ada"}')).toEqual({ name: 'Ada' })
	expect(codec.encode(undefined)).toBe('undefined')
	expect(codec.decode('undefined')).toBeUndefined()
})
