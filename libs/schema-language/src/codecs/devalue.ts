import { Codec } from '@gorchestra/schema'
import { parse, stringify } from 'devalue'

export const devalueCodec = new Codec({
	encode(value) {
		return stringify(value)
	},
	decode(encoded) {
		return parse(encoded) as unknown
	},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('preserves own undefined fields, array positions, and null', () => {
		const value = {
			decision: undefined,
			items: [undefined, null, 'draft'],
		}
		const encoded = devalueCodec.encode(value)
		const decoded = devalueCodec.decode(encoded) as typeof value

		expect(Object.hasOwn(decoded, 'decision')).toBe(true)
		expect(decoded.decision).toBeUndefined()
		expect(decoded.items).toEqual([undefined, null, 'draft'])
	})

	it('preserves sparse array positions and rejects unsupported values and invalid encodings', () => {
		const sparse = new Array<unknown>(3)
		sparse[1] = undefined
		sparse[2] = null
		const decoded = devalueCodec.decode(devalueCodec.encode(sparse)) as unknown[]

		expect(decoded).toHaveLength(3)
		expect(Object.hasOwn(decoded, 0)).toBe(false)
		expect(Object.hasOwn(decoded, 1)).toBe(true)
		expect(decoded[1]).toBeUndefined()
		expect(decoded[2]).toBeNull()
		expect(() => devalueCodec.encode(() => undefined)).toThrow()
		expect(() => devalueCodec.decode('not an encoding')).toThrow()
	})
}
