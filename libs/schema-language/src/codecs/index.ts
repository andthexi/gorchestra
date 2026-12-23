import { Codec } from '@gorchestra/schema'
import { parse, stringify } from 'devalue'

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

export const devalueCodec = new Codec({
	encode(value) {
		return stringify(value)
	},
	decode(encoded) {
		return parse(encoded) as unknown
	},
})
