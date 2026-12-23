export type LanguageEncoding<CodecKey extends string = string> = {
	codec: CodecKey
	value: string
}

export type CodecDefinition = {
	encode: (value: unknown) => string
	decode: (encoded: string) => unknown
}

export class Codec {
	readonly encode: (value: unknown) => string
	readonly decode: (encoded: string) => unknown

	constructor(definition: CodecDefinition) {
		this.encode = definition.encode
		this.decode = definition.decode
	}
}
