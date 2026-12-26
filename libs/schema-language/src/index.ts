import { Language } from '@gorchestra/schema'

import { devalueCodec } from './codecs/devalue.js'
import { jsonCodec } from './codecs/json.js'
import { listType } from './types/list.js'
import { numberType } from './types/number.js'
import { objectType } from './types/object.js'
import { stringType } from './types/string.js'
import { tupleType } from './types/tuple.js'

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
