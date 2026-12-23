import { Language } from '@gorchestra/schema'
import type { Codec } from '@gorchestra/schema'

import { jsonCodec, devalueCodec } from '../codecs/index.js'
import { minimumLength } from '../rules/minimum-length.js'
import { boxType } from '../types/box.js'
import { listType } from '../types/list.js'
import { numberType } from '../types/number.js'
import { objectType } from '../types/object.js'
import { stringType } from '../types/string.js'
import { tupleType } from '../types/tuple.js'

export function createLanguage<const Codecs extends Record<string, Codec>>(codecs: Codecs) {
	return Language.from({
		types: {
			string: stringType,
			number: numberType,
			list: listType,
			box: boxType,
			tuple: tupleType,
			object: objectType,
		},
		codecs,
	})
}

export const language = createLanguage({
	json: jsonCodec,
	devalue: devalueCodec,
})

export const s = language.compile()

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('compiles and restores the assembled concrete language', () => {
		const schema = s.object({ name: s.string().min(2), tags: s.list(s.string()) })
		const restored = language.restore(JSON.parse(JSON.stringify(schema.describe())))

		expect(restored.validate({ name: 'Ada', tags: ['schema'] })).toEqual({
			valid: true,
			value: { name: 'Ada', tags: ['schema'] },
		})
		expect(restored.validate({ name: 'A', tags: ['schema'] })).toMatchObject({ valid: false })
		expect(language.describe().types.string?.rules).toEqual({ min: minimumLength.describe() })
	})
}
