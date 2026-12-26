import { Language } from '@gorchestra/schema'

import { devalueCodec } from './codecs/devalue.js'
import { jsonCodec } from './codecs/json.js'
import { listType } from './types/list'
import { numberType } from './types/number'
import { objectType } from './types/object'
import { stringType } from './types/string'
import { tupleType } from './types/tuple'

export * from '@gorchestra/schema'

export const language = Language.from({
	types: {
		string: stringType,
		number: numberType,
		list: listType,
		tuple: tupleType,
		object: objectType,
	},
	codecs: {
		json: jsonCodec,
		devalue: devalueCodec,
	},
})

export const s = language.compile()
