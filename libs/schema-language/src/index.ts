import type { Acceptance, Schema as SchemaInstance } from '@gorchestra/schema'
import { Language } from '@gorchestra/schema'

import { devalueCodec } from './codecs/devalue.js'
import { jsonCodec } from './codecs/json.js'
import { booleanType } from './types/boolean.js'
import { defaultType } from './types/default.js'
import { discriminateType } from './types/discriminate.js'
import { inType } from './types/in.js'
import { isType } from './types/is.js'
import { listType } from './types/list'
import { nullType } from './types/null.js'
import { nullableType } from './types/nullable.js'
import { nullishType } from './types/nullish.js'
import { numberType } from './types/number'
import { objectType } from './types/object'
import { optionalType } from './types/optional.js'
import { orType } from './types/or.js'
import { recordType } from './types/record/index.js'
import { stringType } from './types/string'
import { tupleType } from './types/tuple'
import { unknownType } from './types/unknown.js'

export type Schema<Value = unknown> = SchemaInstance<Value, Record<never, never>, boolean, Acceptance<unknown>>
export type SyncSchema<Value = unknown> = SchemaInstance<Value, Record<never, never>, false, Acceptance<unknown>>
export type {
	SchemaDescription,
	SchemaValue,
	ValidationError,
	ValidationPathError,
	ValidationResult,
} from '@gorchestra/schema'

export const language = Language.from({
	types: {
		string: stringType,
		number: numberType,
		boolean: booleanType,
		null: nullType,
		unknown: unknownType,
		optional: optionalType,
		nullable: nullableType,
		nullish: nullishType,
		default: defaultType,
		record: recordType,
		discriminate: discriminateType,
		or: orType,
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
		expect(Object.keys(s)).toEqual([
			'string',
			'number',
			'boolean',
			'null',
			'unknown',
			'optional',
			'nullable',
			'nullish',
			'default',
			'record',
			'discriminate',
			'or',
			'is',
			'in',
			'list',
			'tuple',
			'object',
		])
		expect(language.describe().types).toEqual({
			string: stringType.describe(),
			number: numberType.describe(),
			boolean: booleanType.describe(),
			null: nullType.describe(),
			unknown: unknownType.describe(),
			optional: optionalType.describe(),
			nullable: nullableType.describe(),
			nullish: nullishType.describe(),
			default: defaultType.describe(),
			record: recordType.describe(),
			discriminate: discriminateType.describe(),
			or: orType.describe(),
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
