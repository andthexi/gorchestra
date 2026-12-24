import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Rule } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import type { CompiledSchema } from '../schema/index.js'
import type { Infer } from '../schema/types.js'
import type { ValidationError, Validator } from '../shared.js'
import { Language } from './index.js'
import { atPath, invalid, mergeErrors, textType, types, valid, Type } from './test-shared.js'

it('validates through a nested generic Language and round-trips its public description', async () => {
	const listType = Type.from<<Value>(element: Schema<Value>) => Schema<readonly Value[]>>({
		arguments: [Argument.schema()],
		compile:
			<Value>(element: Schema<Value>): Validator<readonly Value[]> =>
			(value) => {
				if (!Array.isArray(value)) return invalid('Expected a list')
				const errors = value.flatMap((item, index) => {
					const result = element.validate(item)
					return result.valid ? [] : atPath(result.errors, index)
				})
				return errors.length === 0
					? valid(value as readonly Value[])
					: { valid: false, errors: mergeErrors(errors) }
			},
	})
	const boxType = Type.from<<Value>(child: Schema<Value>) => Schema<{ value: Value }>>({
		arguments: [Argument.schema()],
		compile:
			<Value>(child: Schema<Value>): Validator<{ value: Value }> =>
			(value) => {
				if (
					value === null ||
					typeof value !== 'object' ||
					Array.isArray(value) ||
					!Object.hasOwn(value, 'value')
				)
					return invalid('Expected a box')
				const result = child.validate((value as { value: unknown }).value)
				return result.valid
					? valid(value as { value: Value })
					: { valid: false, errors: atPath(result.errors, 'value') }
			},
	})
	const nestedLanguage = Language.from({ types: { text: textType, list: listType, box: boxType }, codecs: {} })
	const nestedTypes = nestedLanguage.compile()
	const schema = nestedTypes.box(nestedTypes.list(nestedTypes.text().min(2, 'Text is too short')))
	const submitted = { value: ['Ada', ''] }
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: false, errors: [{ path: ['value', 1], messages: ['Text is too short'] }] })
	expectTypeOf<Infer<typeof schema>>().toEqualTypeOf<{ value: readonly string[] }>()

	const description = schema.describe()
	const restored = nestedLanguage.restore(JSON.parse(JSON.stringify(description)) as unknown)

	expect(restored).toBeInstanceOf(Schema)
	expect(restored.describe()).toEqual(description)
	expect(await restored.validateAsync(submitted)).toEqual(result)
})

it('orders Type and Rule checks and groups root messages without loss', () => {
	const order: string[] = []
	const first = Rule.from({
		compile: (): Validator<string> => () => {
			order.push('first')
			return invalid('same')
		},
	})
	const second = Rule.from({
		compile: (): Validator<string> => () => {
			order.push('second')
			return invalid('same')
		},
	})
	type OrderedRules = { first: typeof first; second: typeof second }
	type OrderedAuthoring = () => CompiledSchema<Schema<string, OrderedRules>>
	const orderedType = Type.from<OrderedAuthoring, OrderedRules>({
		rules: { first, second },
		compile: () =>
			((value) => {
				order.push('type')
				return typeof value === 'string' ? valid(value) : invalid('not text')
			}) satisfies Validator<string>,
	})
	const ordered = Language.from({ types: { ordered: orderedType }, codecs: {} })
		.compile()
		.ordered()
		.first()
		.second()
	const validation = ordered.validate('x')
	expect(validation).toEqual({ valid: false, errors: [{ path: [], messages: ['same', 'same'] }] })
	expect(order).toEqual(['type', 'first', 'second'])

	order.length = 0
	expect(ordered.validate(42)).toEqual({ valid: false, errors: [{ path: [], messages: ['not text'] }] })
	expect(order).toEqual(['type'])

	const rootRule = Rule.from({ compile: (): Validator<string> => () => invalid('root rule') })
	type RootRules = { rootRule: typeof rootRule }
	type RootAuthoring = () => CompiledSchema<Schema<string, RootRules>>
	const rootType = Type.from<RootAuthoring, RootRules>({
		rules: { rootRule },
		compile: () =>
			((value) =>
				typeof value === 'string' ? valid(value) : invalid('Expected text')) satisfies Validator<string>,
	})
	const rootSchema = Language.from({ types: { root: rootType }, codecs: {} })
		.compile()
		.root()
		.rootRule()
	expect(rootSchema.validate('x')).toEqual({ valid: false, errors: [{ path: [], messages: ['root rule'] }] })
	const groupedRoot = rootSchema.rootRule().rootRule()
	expect(groupedRoot.validate('x')).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['root rule', 'root rule', 'root rule'] }],
	})

	const collectedType = Type.from({
		arguments: [Argument.schema()],
		compile: (child: Schema<unknown>) =>
			((value) => {
				const selected = child.validate(value)
				if (selected.valid) return valid(value)
				return {
					valid: false,
					errors: mergeErrors(
						atPath(selected.errors, 'outer', 'child'),
						atPath(selected.errors, 'outer', 'child'),
						atPath(selected.errors, 0),
						atPath(selected.errors, '0'),
						[{ path: ['0'], messages: ['same'] }],
					),
				}
			}) satisfies Validator<unknown>,
	})
	const collectedLanguage = Language.from({ types: { collected: collectedType }, codecs: {} })
	const collected = collectedLanguage.compile().collected(types.text().min(2, 'same').min(2, 'same'))
	const repeatedCollection = collected.validate('')
	const uncollectedAlternative = Type.from({
		arguments: [Argument.schema()],
		compile: (child: Schema<unknown>) =>
			((value) => {
				child.validate(value)
				return valid(value)
			}) satisfies Validator<unknown>,
	})
	const uncollected = Language.from({ types: { uncollected: uncollectedAlternative }, codecs: {} })
		.compile()
		.uncollected(types.text().min(2, 'ignored'))
	expect(uncollected.validate('')).toEqual({ valid: true, value: '' })
	expect(repeatedCollection).toEqual({
		valid: false,
		errors: [
			{ path: ['outer', 'child'], messages: ['same', 'same', 'same', 'same'] },
			{ path: [0], messages: ['same', 'same'] },
			{ path: ['0'], messages: ['same', 'same', 'same'] },
		],
	})
	expect(collected.validate('')).toEqual(repeatedCollection)
})

it('validates mixed record/list/box composition with typed paths and optional-record omission', async () => {
	const recordType = Type.from({
		arguments: [Argument.record(Argument.optional(Argument.schema()))],
		compile: (fields: Record<string, Schema<unknown> | undefined>) =>
			((value) => {
				if (value === null || typeof value !== 'object' || Array.isArray(value))
					return invalid('Expected a record')
				const errors: ValidationError[] = []
				for (const [key, field] of Object.entries(fields)) {
					if (field === undefined) continue
					const result = field.validate((value as Record<string, unknown>)[key])
					if (!result.valid) errors.push(...atPath(result.errors, key))
				}
				return errors.length === 0
					? valid(value as Record<string, unknown>)
					: { valid: false, errors: mergeErrors(errors) }
			}) satisfies Validator<Record<string, unknown>>,
	})
	const listType = Type.from({
		arguments: [Argument.schema()],
		compile: (child: Schema<unknown>) =>
			((value) => {
				if (!Array.isArray(value)) return invalid('Expected a list')
				const errors = value.flatMap((item, index) => {
					const result = child.validate(item)
					return result.valid ? [] : atPath(result.errors, index)
				})
				return errors.length === 0 ? valid(value) : { valid: false, errors: mergeErrors(errors) }
			}) satisfies Validator<readonly unknown[]>,
	})
	const boxType = Type.from({
		arguments: [Argument.schema()],
		compile: (child: Schema<unknown>) =>
			((value) => {
				if (
					value === null ||
					typeof value !== 'object' ||
					Array.isArray(value) ||
					!Object.hasOwn(value, 'value')
				)
					return invalid('Expected a box')
				const result = child.validate((value as { value: unknown }).value)
				if (result.valid) return valid(value as { value: unknown })
				return {
					valid: false,
					errors: mergeErrors(
						atPath(result.errors, 'value'),
						[{ path: [], messages: ['box rejected'] }].map((error) => ({ ...error, path: ['value'] })),
					),
				}
			}) satisfies Validator<{ value: unknown }>,
	})
	const mixedLanguage = Language.from({
		types: { text: textType, record: recordType, list: listType, box: boxType },
		codecs: {},
	})
	const mixed = mixedLanguage.compile()
	const row = mixed.record({
		'0': mixed.text().min(2, 'short').min(3, 'short').min(3, 'dotted'),
		'a.b': mixed.text().min(2, 'key'),
		omitted: undefined,
	})
	const nested = mixed.box(mixed.list(row))
	const submitted = { value: [{ '0': '', 'a.b': '' }] }

	expect(nested.describe()).toEqual({
		type: 'box',
		arguments: [
			{
				type: 'list',
				arguments: [
					{
						type: 'record',
						arguments: [
							{
								'0': {
									type: 'text',
									rules: [
										{ type: 'min', arguments: [2, 'short'] },
										{ type: 'min', arguments: [3, 'short'] },
										{ type: 'min', arguments: [3, 'dotted'] },
									],
								},
								'a.b': { type: 'text', rules: [{ type: 'min', arguments: [2, 'key'] }] },
								omitted: undefined,
							},
						],
					},
				],
			},
		],
	})
	expect(nested.validate(submitted)).toEqual({
		valid: false,
		errors: [
			{ path: ['value', 0, '0'], messages: ['short', 'short', 'dotted'] },
			{ path: ['value', 0, 'a.b'], messages: ['key'] },
			{ path: ['value'], messages: ['box rejected'] },
		],
	})

	const prototypeField = { ['__proto__']: mixed.text().min(2, 'prototype key') }
	const keyedRecord = mixed.record({
		'0': mixed.text().min(2, 'index-looking key'),
		'a.b': mixed.text().min(2, 'literal dotted key'),
		...prototypeField,
	})
	expect(keyedRecord.validate({ '0': '', 'a.b': '' })).toEqual({
		valid: false,
		errors: [
			{ path: ['0'], messages: ['index-looking key'] },
			{ path: ['a.b'], messages: ['literal dotted key'] },
			{ path: ['__proto__'], messages: ['Expected text'] },
		],
	})

	const transformedKeyedRecord = keyedRecord.validate({
		'0': ' kept ',
		'a.b': ' retained ',
		['__proto__']: 'proto retained',
	})
	expect(transformedKeyedRecord).toEqual({
		valid: true,
		value: { '0': ' kept ', 'a.b': ' retained ', ['__proto__']: 'proto retained' },
	})
	if (transformedKeyedRecord.valid) expect(Object.hasOwn(transformedKeyedRecord.value, '__proto__')).toBe(true)

	const restored = mixedLanguage.restore(JSON.parse(JSON.stringify(nested.describe())) as unknown)
	expect(restored.describe()).toEqual(nested.describe())
	expect(await restored.validateAsync(submitted)).toEqual(nested.validate(submitted))
})
