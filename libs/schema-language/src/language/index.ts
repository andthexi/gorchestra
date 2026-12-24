import { Language } from '@gorchestra/schema'

import { devalueCodec } from '../codecs/devalue.js'
import { jsonCodec } from '../codecs/json.js'
import { minimumLength } from '../rules/minimum-length.js'
import { boxType } from '../types/box.js'
import { listType } from '../types/list.js'
import { numberType } from '../types/number.js'
import { objectType } from '../types/object.js'
import { stringType } from '../types/string.js'
import { tupleType } from '../types/tuple.js'

export const language = Language.from({
	types: {
		string: stringType,
		number: numberType,
		list: listType,
		box: boxType,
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

	it('compiles and restores the assembled concrete language', async () => {
		const schema = s.object({ name: s.string().min(2), tags: s.list(s.string()) })
		const restored = language.restore(JSON.parse(JSON.stringify(schema.describe())))

		expect(await restored.validateAsync({ name: 'Ada', tags: ['schema'] })).toEqual({
			valid: true,
			value: { name: 'Ada', tags: ['schema'] },
		})
		expect(await restored.validateAsync({ name: 'A', tags: ['schema'] })).toMatchObject({ valid: false })
		expect(language.describe().types.string?.rules).toEqual({ min: minimumLength.describe() })
	})
}
