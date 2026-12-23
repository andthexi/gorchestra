import { Language } from '@gorchestra/schema'

import { minimumLength } from './rules/minimum-length.js'
import { boxType } from './types/box.js'
import { listType } from './types/list.js'
import { numberType } from './types/number.js'
import { objectType } from './types/object.js'
import { stringType } from './types/string.js'
import { tupleType } from './types/tuple.js'

export const language = new Language({
	string: stringType,
	number: numberType,
	list: listType,
	box: boxType,
	tuple: tupleType,
	object: objectType,
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('compiles and restores the assembled concrete language', () => {
		const s = language.compile()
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
