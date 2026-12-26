import { Language } from '@gorchestra/schema'

import { devalueCodec } from './codecs/devalue.js'
import { jsonCodec } from './codecs/json.js'
import { booleanType } from './types/boolean.js'
import { inType } from './types/in.js'
import { isType } from './types/is.js'
import { listType } from './types/list'
import { nullType } from './types/null.js'
import { numberType } from './types/number'
import { objectType } from './types/object'
import { stringType } from './types/string'
import { tupleType } from './types/tuple'

export * from '@gorchestra/schema'

export const language = Language.from({
	types: {
		string: stringType,
		number: numberType,
		boolean: booleanType,
		null: nullType,
		is: isType,
		in: inType,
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

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('wires the concrete Type factories and codecs', () => {
		expect(Object.keys(s)).toEqual(['string', 'number', 'boolean', 'null', 'is', 'in', 'list', 'tuple', 'object'])
		expect(language.describe().types).toEqual({
			string: stringType.describe(),
			number: numberType.describe(),
			boolean: booleanType.describe(),
			null: nullType.describe(),
			is: isType.describe(),
			in: inType.describe(),
			list: listType.describe(),
			tuple: tupleType.describe(),
			object: objectType.describe(),
		})
		expect(language.encode('catalog', 'json')).toEqual({ codec: 'json', value: jsonCodec.encode('catalog') })
		expect(language.encode('catalog', 'devalue')).toEqual({
			codec: 'devalue',
			value: devalueCodec.encode('catalog'),
		})
	})
}
