import { Language } from '@gorchestra/schema'
import { expect, it } from 'vitest'

import { objectType } from '../types/object.js'
import { stringType } from '../types/string.js'
import { jsonCodec, devalueCodec } from './index.js'

it('preserves own undefined fields, array positions, and null with the actual devalue codec', () => {
	const language = Language.from({
		types: { string: stringType, object: objectType },
		codecs: { json: jsonCodec, devalue: devalueCodec },
	})
	const value = {
		decision: undefined,
		items: [undefined, null, 'draft'],
	}
	const envelope = language.encode(value, 'devalue')
	const decoded = language.decode(JSON.parse(JSON.stringify(envelope))) as typeof value

	expect(Object.hasOwn(decoded, 'decision')).toBe(true)
	expect(decoded.decision).toBeUndefined()
	expect(decoded.items).toEqual([undefined, null, 'draft'])
})

it('uses ordinary JSON semantics and rejects a root undefined', () => {
	const language = Language.from({
		types: { string: stringType, object: objectType },
		codecs: { json: jsonCodec, devalue: devalueCodec },
	})
	const value = { name: 'Ada', tags: ['schema'], decision: null }
	const encoded = language.encode(value, 'json')

	expect(language.decode(JSON.parse(JSON.stringify(encoded)))).toEqual(value)
	expect(() => language.encode(undefined, 'json')).toThrow(TypeError)
	const decoded = jsonCodec.decode(jsonCodec.encode({ decision: undefined })) as Record<string, unknown>
	expect(Object.hasOwn(decoded, 'decision')).toBe(false)
})
