import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import type { ValidationResult } from '../shared.js'
import { Type } from '../type/index.js'
import { Language } from './index.js'

it('retains optional list elements and own-undefined record fields through describe and restore', () => {
	let observedList: readonly (string | undefined)[] | undefined
	let observedRecord: Record<string, string | undefined> | undefined
	const configured = Type.from({
		arguments: [
			Argument.list(Argument.optional(Argument.string())),
			Argument.record(Argument.optional(Argument.string())),
		],
		compile: (list: readonly (string | undefined)[], record: Record<string, string | undefined>) => {
			observedList = list
			observedRecord = record
			return (_value: unknown): ValidationResult<unknown> => ({ valid: true, value: undefined })
		},
	})
	const language = Language.from({ types: { configured }, codecs: {} })
	const record = { present: undefined, value: 'kept' }
	const schema = language.compile().configured(['before', undefined, 'after'], record)

	expectTypeOf<Parameters<typeof language.compile>['length']>().toEqualTypeOf<0>()
	expect(observedList).toEqual(['before', undefined, 'after'])
	expect(observedRecord).toBe(record)
	expect(Object.hasOwn(observedRecord as object, 'present')).toBe(true)
	expect(schema.describe()).toEqual({
		type: 'configured',
		arguments: [['before', undefined, 'after'], { present: undefined, value: 'kept' }],
	})
	const restored = language.restore(schema.describe())
	expect(restored.describe()).toEqual(schema.describe())
	expect(observedList).toEqual(['before', undefined, 'after'])
	expect(Object.hasOwn(observedRecord as object, 'present')).toBe(true)
})

it('preserves the supplied trailing optional argument position', () => {
	const observed: (number | string | undefined)[][] = []
	const configured = Type.from({
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile: (required: number, optional?: string) => {
			observed.push([required, optional])
			return (_value: unknown): ValidationResult<unknown> => ({ valid: true, value: undefined })
		},
	})
	const language = Language.from({ types: { configured }, codecs: {} })
	const omitted = language.compile().configured(4)
	const explicit = language.compile().configured(4, undefined)

	expect(omitted.describe()).toEqual({ type: 'configured', arguments: [4] })
	expect(explicit.describe()).toEqual({ type: 'configured', arguments: [4, undefined] })
	expect(observed).toEqual([
		[4, undefined],
		[4, undefined],
	])
	expect(language.restore(omitted.describe()).describe()).toEqual(omitted.describe())
	expect(language.restore(explicit.describe()).describe()).toEqual(explicit.describe())
	expect(observed.slice(2)).toEqual([
		[4, undefined],
		[4, undefined],
	])
})

it('checks malformed encodings and missing codecs at the Language boundary', () => {
	const language = Language.from({ types: {}, codecs: {} })

	expect(() => language.decode({ codec: 'missing', value: 'x' })).toThrow(PipeError)
	expect(() => language.decode({ codec: 'missing', value: 'x', extra: true })).toThrow(PipeError)
	expect(() => language.decode(null)).toThrow(PipeError)
})
