export class Codec {
	readonly encode: (value: unknown) => string
	readonly decode: (encoded: string) => unknown

	constructor(definition: { encode: (value: unknown) => string; decode: (encoded: string) => unknown }) {
		this.encode = definition.encode
		this.decode = definition.decode
	}
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('retains the supplied encode and decode callbacks', () => {
		const encode = (value: unknown) => 'encoded:' + String(value)
		const decode = (encoded: string) => ({ encoded })
		const codec = new Codec({ encode, decode })
		expect(codec.encode).toBe(encode)
		expect(codec.decode).toBe(decode)
		expect(codec.encode('value')).toBe('encoded:value')
		expect(codec.decode('encoded:value')).toEqual({ encoded: 'encoded:value' })
	})
}
