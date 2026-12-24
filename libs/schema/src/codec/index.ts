export class Codec {
	readonly encode: (value: unknown) => string
	readonly decode: (encoded: string) => unknown

	constructor(definition: { encode: (value: unknown) => string; decode: (encoded: string) => unknown }) {
		this.encode = definition.encode
		this.decode = definition.decode
	}
}
