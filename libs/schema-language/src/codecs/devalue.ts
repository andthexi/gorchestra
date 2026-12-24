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
}
