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
import { nodeType, pinnedNodeType } from './types/node.js'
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
import { undefinedType } from './types/undefined.js'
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

export type { NodeReference, PinnedNodeReference } from './types/node.js'

export const language = Language.from({
	types: {
		string: stringType,
		number: numberType,
		boolean: booleanType,
		null: nullType,
		undefined: undefinedType,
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
		node: nodeType,
		pinnedNode: pinnedNodeType,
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
			'undefined',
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
			'node',
			'pinnedNode',
		])
		expect(language.describe().types).toEqual({
			string: stringType.describe(),
			number: numberType.describe(),
			boolean: booleanType.describe(),
			null: nullType.describe(),
			undefined: undefinedType.describe(),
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
			node: nodeType.describe(),
			pinnedNode: pinnedNodeType.describe(),
		})
		expect(language.encode('catalog', 'json')).toEqual({ codec: 'json', value: jsonCodec.encode('catalog') })
		expect(language.encode('catalog', 'devalue')).toEqual({
			codec: 'devalue',
			value: devalueCodec.encode('catalog'),
		})
	})

	it('restores the registered Undefined factory and its optional message', async () => {
		for (const [schema, message] of [
			[s.undefined(), 'is not undefined'],
			[s.undefined('Expected undefined'), 'Expected undefined'],
		] as const) {
			const restored = language.restore(schema.describe())
			expect(restored.describe()).toEqual(schema.describe())
			expect(await restored.assertAsync(undefined)).toBeUndefined()
			const rejected = await restored.validateAsync(null)
			if (rejected.valid) throw new Error('Expected restored Undefined rejection')
			expect(rejected.error.errors).toEqual([{ path: [], messages: [message] }])
		}
	})

	it('composes the registered Undefined Schema in an outcome envelope', async () => {
		const schema = s.object({ status: s.is('success'), value: s.undefined() })
		expect(await schema.assertAsync({ status: 'success' })).toEqual({ status: 'success', value: undefined })
		expect(await schema.assertAsync({ status: 'success', value: undefined })).toEqual({
			status: 'success',
			value: undefined,
		})
		const rejected = await schema.validateAsync({ status: 'success', value: 'concrete' })
		if (rejected.valid) throw new Error('Expected envelope payload rejection')
		expect(rejected.error.errors).toEqual([{ path: ['value'], messages: ['is not undefined'] }])
	})
}
