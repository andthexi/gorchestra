import { Codec } from '@gorchestra/schema'

export const jsonCodec = new Codec({
	encode(value) {
		const encoded = JSON.stringify(value)
		if (encoded === undefined)
			throw new TypeError('The json codec cannot encode a value without a JSON representation')
		return encoded
	},
	decode(encoded) {
		return JSON.parse(encoded) as unknown
	},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('uses native JSON semantics and rejects a root undefined', () => {
		const value = { name: 'Ada', tags: ['schema'], decision: null }
		const encoded = jsonCodec.encode(value)

		expect(JSON.parse(encoded)).toEqual(value)
		expect(() => jsonCodec.encode(undefined)).toThrow(TypeError)
		const decoded = jsonCodec.decode(jsonCodec.encode({ decision: undefined })) as Record<string, unknown>
		expect(Object.hasOwn(decoded, 'decision')).toBe(false)
	})
}
