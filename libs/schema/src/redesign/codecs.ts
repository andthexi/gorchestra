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
		const encode = (value: unknown): string => JSON.stringify(value) ?? 'undefined'
		const decode = (encoded: string): unknown => (encoded === 'undefined' ? undefined : JSON.parse(encoded))
		const codec = new Codec({ encode, decode })

		expect(codec.encode({ name: 'Ada' })).toBe('{"name":"Ada"}')
		expect(codec.decode('{"name":"Ada"}')).toEqual({ name: 'Ada' })
		expect(codec.encode(undefined)).toBe('undefined')
		expect(codec.decode('undefined')).toBeUndefined()
	})
}
