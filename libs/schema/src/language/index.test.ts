import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Codec } from '../codec/index.js'
import { Rule } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import type { Infer, SchemaWithRules } from '../schema/types.js'
import type { ValidationError, ValidationResult, Validator } from '../shared.js'
import { Type } from '../type/index.js'
import { Language } from './index.js'

function invoke(value: unknown, receiver: unknown, args: unknown[]): void {
	Reflect.apply(value as (...arguments_: unknown[]) => unknown, receiver, args)
}

function valid<Value>(value: Value): ValidationResult<Value> {
	return { valid: true, value }
}

function invalid(...messages: string[]): ValidationResult<never> {
	return { valid: false, errors: [{ path: [], messages }] }
}

function atPath(errors: readonly ValidationError[], ...prefix: (string | number)[]): ValidationError[] {
	return errors.map((error) => ({ path: [...prefix, ...error.path], messages: [...error.messages] }))
}

function mergeErrors(...groups: readonly ValidationError[][]): ValidationError[] {
	const merged = new Map<string, ValidationError>()
	for (const error of groups.flat()) {
		const key = JSON.stringify(error.path)
		const current = merged.get(key)
		if (current === undefined) merged.set(key, { path: [...error.path], messages: [...error.messages] })
		else current.messages.push(...error.messages)
	}
	return [...merged.values()]
}

const minimumLength = Rule.from({
	arguments: [Argument.number(), Argument.optional(Argument.string())],
	compile:
		(minimum: number, message?: string): Validator<unknown> =>
		(value) => {
			const size = typeof value === 'string' || Array.isArray(value) ? value.length : -1
			return size >= (minimum ?? 0) ? valid(value) : invalid(message ?? 'Too short')
		},
})

type TextRules = { min: typeof minimumLength }
type TextAuthoring = () => SchemaWithRules<Schema<string, TextRules>, TextRules>
const textType = Type.from<TextAuthoring, TextRules>({
	rules: { min: minimumLength },
	compile: (): Validator<string> => (value) => (typeof value === 'string' ? valid(value) : invalid('Expected text')),
})

const language = Language.from({ types: { text: textType }, codecs: {} })
const types = language.compile()

it('validates through a nested generic Language and round-trips its public description', () => {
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
	expect(restored.validate(submitted)).toEqual(result)
})

it('returns a successful validator replacement value and accepts raw input of another type', () => {
	const schema = types.text()
	const replacement = 'normalized'
	const transformed = Schema.from<string>('transformed', (_value) => ({ valid: true, value: replacement }))
	const result = transformed.validate(37)

	expect(schema.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	expect(result).toEqual({ valid: true, value: replacement })
	if (result.valid) expect(result.value).toBe(replacement)
})

it('returns the submitted value identity after successful validation', () => {
	const schema = types.text()
	const submitted = 'Ada'
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: true, value: submitted })
	if (result.valid) expect(result.value).toBe(submitted)
})

it('retains optional collection values, own undefined fields, and exact supplied argument arity', () => {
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
			return (_value: unknown) => ({ valid: true, value: undefined })
		},
	})
	const configuredLanguage = Language.from({ types: { configured }, codecs: {} })
	const record = { present: undefined, value: 'kept' }
	const schema = configuredLanguage.compile().configured(['before', undefined, 'after'], record)
	expect(observedList).toEqual(['before', undefined, 'after'])
	expect(observedRecord).toBe(record)
	expect(Object.hasOwn(observedRecord as object, 'present')).toBe(true)
	expect(schema.describe()).toEqual({
		type: 'configured',
		arguments: [['before', undefined, 'after'], { present: undefined, value: 'kept' }],
	})
	const restored = configuredLanguage.restore(schema.describe())
	expect(restored.describe()).toEqual(schema.describe())
	expect(observedList).toEqual(['before', undefined, 'after'])
	expect(observedRecord).toEqual(record)
	expect(Object.hasOwn(observedRecord as object, 'present')).toBe(true)

	const observedArguments: unknown[][] = []
	const optional = Type.from({
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile: (...args: [number, optional?: string]) => {
			observedArguments.push(args)
			return (_value: unknown) => ({ valid: true, value: undefined })
		},
	})
	const optionalLanguage = Language.from({ types: { optional }, codecs: {} })
	const factory = optionalLanguage.compile().optional
	const omitted = Reflect.apply(factory, undefined, [4]) as unknown as Schema<unknown>
	const explicit = Reflect.apply(factory, undefined, [4, undefined]) as unknown as Schema<unknown>
	expect(omitted.describe()).toEqual({ type: 'optional', arguments: [4] })
	expect(explicit.describe()).toEqual({ type: 'optional', arguments: [4, undefined] })
	expect(observedArguments).toEqual([[4], [4, undefined]])
	const restoredOmitted = optionalLanguage.restore(omitted.describe())
	const restoredExplicit = optionalLanguage.restore(explicit.describe())
	expect(restoredOmitted.describe()).toEqual(omitted.describe())
	expect(restoredExplicit.describe()).toEqual(explicit.describe())
	expect(observedArguments.slice(2)).toEqual([[4], [4, undefined]])
})

it('uses native envelope parsing and registered codec routing', () => {
	const calls: string[] = []
	const codec = new Codec({
		encode: (value) => {
			calls.push('encode')
			return JSON.stringify(value) ?? ''
		},
		decode: (encoded) => {
			calls.push('decode')
			return JSON.parse(encoded) as unknown
		},
	})
	const alternate = new Codec({
		encode: (value) => {
			calls.push('alternate encode')
			return `alternate:${String(value)}`
		},
		decode: (encoded) => {
			calls.push('alternate decode')
			return encoded.slice('alternate:'.length)
		},
	})
	const language = Language.from({ types: {}, codecs: { codec, alternate } })
	expectTypeOf<Parameters<typeof language.encode>>().toEqualTypeOf<[value: unknown, codec: 'codec' | 'alternate']>()
	expectTypeOf<ReturnType<typeof language.decode>>().toEqualTypeOf<unknown>()
	const encoded = language.encode({ value: 1 }, 'codec')
	expect(calls).toEqual(['encode'])
	expect(language.decode({ ...encoded, extra: true })).toEqual({ value: 1 })
	const inherited = Object.assign(Object.create({ codec: 'codec' }), { value: '{"value":1}' }) as unknown
	expect(language.decode(inherited)).toEqual({ value: 1 })
	expect(language.encode('Ada', 'alternate')).toEqual({ codec: 'alternate', value: 'alternate:Ada' })
	expect(language.decode({ codec: 'alternate', value: 'alternate:Ada' })).toBe('Ada')
	expect(calls).toEqual(['encode', 'decode', 'decode', 'alternate encode', 'alternate decode'])
})

it('does not call codecs while describing Languages and propagates codec errors', () => {
	const thrown = new Error('codec failure')
	let codecCalls = 0
	const codec = new Codec({
		encode: () => {
			codecCalls += 1
			throw thrown
		},
		decode: () => {
			codecCalls += 1
			throw thrown
		},
	})
	const textType = Type.from({ label: 'Text', compile: () => (value: unknown) => valid(value) })
	const language = Language.from({ types: { text: textType }, codecs: { codec } })
	expect(language.describe()).toEqual({ types: { text: { label: 'Text' } } })
	expect(codecCalls).toBe(0)
	const schema = language.compile().text()
	expect(codecCalls).toBe(0)
	expect(schema.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	expect(codecCalls).toBe(0)
	const description = schema.describe()
	expect(description).toEqual({ type: 'text' })
	expect(codecCalls).toBe(0)
	const restored = language.restore(description)
	expect(codecCalls).toBe(0)
	expect(restored.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	expect(codecCalls).toBe(0)
	expect(restored.describe()).toEqual(description)
	expect(codecCalls).toBe(0)
	expect(() => language.encode(null, 'codec')).toThrow(thrown)
	expect(codecCalls).toBe(1)
	expect(() => language.decode({ codec: 'codec', value: '' })).toThrow(thrown)
	expect(codecCalls).toBe(2)
})

it('requires registered codec keys and validates envelope fields before decoding', () => {
	let decodes = 0
	const codec = new Codec({
		encode: () => {
			throw new Error('Encoding must not run')
		},
		decode: () => {
			decodes += 1
			return null
		},
	})
	const language = Language.from({ types: {}, codecs: { codec } })

	// @ts-expect-error Codec selection is required.
	expect(() => language.encode(null)).toThrow()
	// @ts-expect-error Undefined cannot select a codec.
	expect(() => language.encode(null, undefined)).toThrow()
	// @ts-expect-error Unknown codec keys are rejected statically.
	expect(() => language.encode(null, 'missing')).toThrow()
	for (const envelope of [null, { codec: 'codec' }, { codec: 'codec', value: 1 }])
		expect(() => language.decode(envelope)).toThrow()
	expect(() => language.decode({ codec: 'missing', value: '' })).toThrow()
	expect(decodes).toBe(0)
})

it('propagates an authored thrown value unchanged', () => {
	const thrown = new Error('authored failure')
	const throwingLanguage = Language.from({
		types: {
			throwing: Type.from({
				compile: (): Validator<unknown> => () => {
					throw thrown
				},
			}),
		},
		codecs: {},
	})
	const schema = throwingLanguage.compile().throwing()
	let caught: unknown

	try {
		schema.validate('input')
	} catch (error) {
		caught = error
	}

	expect(caught).toBe(thrown)
})

it('returns native Valleyed PipeError for a description that does not match the language', () => {
	let caught: unknown

	try {
		language.restore({ type: 'missing' })
	} catch (error) {
		caught = error
	}

	expect(caught).toBeInstanceOf(PipeError)
})

it('describes argument descriptors and normalizes only authored configuration', () => {
	const descriptors = [
		Argument.string({ label: 'Text' }),
		Argument.number(),
		Argument.boolean(),
		Argument.schema(),
		Argument.optional(Argument.string()),
		Argument.optional(Argument.list(Argument.string())),
		Argument.record(Argument.number()),
		Argument.list(Argument.string()),
		Argument.list(Argument.optional(Argument.string())),
	]

	expect(descriptors.map((argument) => argument.describe())).toEqual([
		{ type: 'string', label: 'Text' },
		{ type: 'number' },
		{ type: 'boolean' },
		{ type: 'schema' },
		{ type: 'optional', argument: { type: 'string' } },
		{ type: 'optional', argument: { type: 'list', argument: { type: 'string' } } },
		{ type: 'record', argument: { type: 'number' } },
		{ type: 'list', argument: { type: 'string' } },
		{ type: 'list', argument: { type: 'optional', argument: { type: 'string' } } },
	])
	expect(Argument.number({ label: 4 } as never).describe()).toEqual({ type: 'number', label: 4 })
	expect(() =>
		Rule.from({
			arguments: [Argument.optional(Argument.string()), Argument.number()],
			compile: () => (_value: unknown) => valid(undefined),
		}),
	).toThrow(PipeError)
	expect(() =>
		Type.from({
			arguments: [Argument.optional(Argument.string()), Argument.number()],
			compile: () => (_value: unknown) => valid(undefined),
		}),
	).toThrow(PipeError)

	let observedRecord: Record<string, number | undefined> | undefined
	let observedEnabled: boolean | undefined
	const configurationType = Type.from({
		arguments: [
			Argument.record(Argument.optional(Argument.number())),
			Argument.optional(Argument.string()),
			Argument.optional(Argument.boolean()),
		],
		compile: (record: Record<string, number | undefined>, _message?: string, enabled?: boolean) => {
			observedRecord = record
			observedEnabled = enabled
			return (_value: unknown) => valid(undefined)
		},
	})
	const configuredLanguage = Language.from({ types: { configured: configurationType }, codecs: {} })
	const originalRecord = { keep: -0, omit: undefined }
	const configured = configuredLanguage.compile().configured(originalRecord, 'enabled', false)

	expect(observedRecord).toEqual({ keep: 0, omit: undefined })
	expect(Object.hasOwn(observedRecord as object, 'omit')).toBe(true)
	expect(observedEnabled).toBe(false)
	expect(originalRecord).toEqual({ keep: -0, omit: undefined })
	expect(configured.describe()).toEqual({
		type: 'configured',
		arguments: [{ keep: 0, omit: undefined }, 'enabled', false],
	})
	expect(configuredLanguage.restore(configured.describe()).describe()).toEqual(configured.describe())
	const finiteType = Type.from({
		arguments: [Argument.list(Argument.number())],
		compile: (_values: readonly number[]) => (_value: unknown) => valid(undefined),
	})
	const finiteFactory = Language.from({ types: { finite: finiteType }, codecs: {} }).compile().finite
	expect(() => invoke(finiteFactory, undefined, [[NaN]])).toThrow(PipeError)

	const unchangedRecord = { count: 3 }
	let forwardedRecord: Record<string, number> | undefined
	const identityConfigType = Type.from({
		arguments: [Argument.record(Argument.number())],
		compile: (record: Record<string, number>) => {
			forwardedRecord = record
			return (_value: unknown) => valid(undefined)
		},
	})
	Language.from({ types: { identityConfig: identityConfigType }, codecs: {} })
		.compile()
		.identityConfig(unchangedRecord)
	expect(forwardedRecord).toBe(unchangedRecord)

	let trailingOptional: string | undefined = 'not called'
	const trailingOptionalType = Type.from({
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile: (_required: number, optional?: string) => {
			trailingOptional = optional
			return (_value: unknown) => valid(undefined)
		},
	})
	const trailingOptionalLanguage = Language.from({ types: { trailingOptional: trailingOptionalType }, codecs: {} })
	const normalized = trailingOptionalLanguage.compile().trailingOptional(4)

	expect(trailingOptional).toBeUndefined()
	expect(normalized.describe()).toEqual({ type: 'trailingOptional', arguments: [4] })

	const optionalRuleSchema = types.text().min(2, undefined)
	expect(optionalRuleSchema.describe()).toEqual({ type: 'text', rules: [{ type: 'min', arguments: [2, undefined] }] })
	expect(optionalRuleSchema.validate('')).toEqual({ valid: false, errors: [{ path: [], messages: ['Too short'] }] })
	const invalidRuleSchema = types.text()
	expect(() => invoke(invalidRuleSchema.min, invalidRuleSchema, ['not a number'])).toThrow(PipeError)

	let observedNested: readonly Record<string, number | undefined>[] | undefined
	const nestedConfigurationType = Type.from({
		arguments: [Argument.list(Argument.record(Argument.optional(Argument.number())))],
		compile: (items: readonly Record<string, number | undefined>[]) => {
			observedNested = items
			return (_value: unknown) => valid(undefined)
		},
	})
	const nestedConfigurationLanguage = Language.from({ types: { nested: nestedConfigurationType }, codecs: {} })
	const nestedConfigurationSource = [{ zero: -0, omit: undefined }]
	const nestedConfiguration = nestedConfigurationLanguage.compile().nested(nestedConfigurationSource)
	expect(observedNested?.[0]?.zero).toBe(0)
	expect(Object.is(observedNested?.[0]?.zero, -0)).toBe(false)
	expect(nestedConfigurationSource).toEqual([{ zero: -0, omit: undefined }])
	expect(nestedConfiguration.describe()).toEqual({
		type: 'nested',
		arguments: [[{ zero: 0, omit: undefined }]],
	})

	const emptyContainerType = Type.from({
		arguments: [Argument.list(Argument.string()), Argument.record(Argument.number())],
		compile: (_items: readonly string[], _fields: Record<string, number>) => (_value: unknown) => valid(undefined),
	})
	const emptyContainerSchema = Language.from({ types: { empty: emptyContainerType }, codecs: {} })
		.compile()
		.empty([], {})
	expect(emptyContainerSchema.describe()).toEqual({ type: 'empty', arguments: [[], {}] })

	type EmptyRules = { check: typeof noArgumentRule }
	type NoArgumentAuthoring = () => SchemaWithRules<Schema<string, EmptyRules>, EmptyRules>
	const noArgumentRule = Rule.from({ compile: () => (() => valid('')) satisfies Validator<string> })
	const noArgumentType = Type.from<NoArgumentAuthoring, EmptyRules>({
		rules: { check: noArgumentRule },
		compile: () =>
			((value) =>
				typeof value === 'string' ? valid(value) : invalid('Expected text')) satisfies Validator<string>,
	})
	const noArgumentLanguage = Language.from({ types: { noArgument: noArgumentType }, codecs: {} })
	const noArgumentSchema = noArgumentLanguage.compile().noArgument().check()
	expect(noArgumentType.describe()).toEqual({ rules: { check: {} } })
	expect(noArgumentSchema.describe()).toEqual({ type: 'noArgument', rules: [{ type: 'check' }] })
	expect(
		noArgumentLanguage
			.restore({ type: 'noArgument', arguments: [], rules: [{ type: 'check', arguments: [] }] })
			.describe(),
	).toEqual(noArgumentSchema.describe())

	const metadataBase = types.text()
	const metadata = metadataBase.metadata({ label: 'Name', description: '' }).min(2)
	const metadataChain = metadata.metadata({ description: 'Updated' }).min(3)
	expect(metadataBase.describe()).toEqual({ type: 'text' })
	expect(metadata.describe()).toEqual({
		type: 'text',
		rules: [{ type: 'min', arguments: [2] }],
		label: 'Name',
		description: '',
	})
	expect(metadataChain.describe()).toEqual({
		type: 'text',
		rules: [
			{ type: 'min', arguments: [2] },
			{ type: 'min', arguments: [3] },
		],
		label: 'Name',
		description: 'Updated',
	})
	expect(language.restore(JSON.parse(JSON.stringify(metadataChain.describe()))).describe()).toEqual(
		metadataChain.describe(),
	)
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
	type OrderedAuthoring = () => SchemaWithRules<Schema<string, OrderedRules>, OrderedRules>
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
	type RootAuthoring = () => SchemaWithRules<Schema<string, RootRules>, RootRules>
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

it('validates mixed record/list/box composition with typed paths and optional-record omission', () => {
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
	expect(restored.validate(submitted)).toEqual(nested.validate(submitted))
})

it('checks exact tuple lengths and reports failing children at numeric indexes', () => {
	const tupleType = Type.from({
		arguments: [Argument.list(Argument.schema())],
		compile: (children: readonly Schema<unknown>[]) =>
			((value) => {
				if (!Array.isArray(value)) return invalid('Expected a tuple')
				if (value.length !== children.length) return invalid(`Expected exactly ${children.length} items`)
				const errors = children.flatMap((child, index) => {
					const result = child.validate(value[index])
					return result.valid ? [] : atPath(result.errors, index)
				})
				return errors.length === 0 ? valid(value) : { valid: false, errors: mergeErrors(errors) }
			}) satisfies Validator<readonly unknown[]>,
	})
	const tupleLanguage = Language.from({ types: { text: textType, tuple: tupleType }, codecs: {} })
	const compiled = tupleLanguage.compile()

	for (const length of [0, 1, 2, 3, 5, 12, 37]) {
		const children = Array.from({ length }, () => compiled.text())
		const tuple = compiled.tuple(children)
		const value = Array.from({ length }, (_, index) => `value ${index}`)

		expect(tuple.validate(value)).toEqual({ valid: true, value })
		expect(tuple.validate([...value, 'extra'])).toEqual({
			valid: false,
			errors: [{ path: [], messages: [`Expected exactly ${length} items`] }],
		})
		if (length > 0) {
			expect(tuple.validate(value.slice(1))).toEqual({
				valid: false,
				errors: [{ path: [], messages: [`Expected exactly ${length} items`] }],
			})
			const malformed: unknown[] = [...value]
			malformed[length - 1] = 42
			expect(tuple.validate(malformed)).toEqual({
				valid: false,
				errors: [{ path: [length - 1], messages: ['Expected text'] }],
			})
		}
	}
})

it('rejects malformed descriptors, configuration, and strict mismatched ASTs with PipeError', () => {
	const configuredType = Type.from({
		arguments: [Argument.number()],
		compile: (_number: number) => (_value: unknown) => valid(undefined),
	})
	const minimumRule = Rule.from({
		arguments: [Argument.number()],
		compile: (_expected: number) => (() => valid('')) satisfies Validator<string>,
	})
	type StrictRules = { exact: typeof minimumRule }
	type StrictAuthoring = () => SchemaWithRules<Schema<string, StrictRules>, StrictRules>
	const strictType = Type.from<StrictAuthoring, StrictRules>({
		rules: { exact: minimumRule },
		compile: () =>
			((value) =>
				typeof value === 'string' ? valid(value) : invalid('Expected text')) satisfies Validator<string>,
	})
	const strictLanguage = Language.from({ types: { configured: configuredType, strict: strictType }, codecs: {} })
	const strictSchema = strictLanguage.compile().strict().exact(3)
	expect(strictLanguage.restore(strictSchema.describe()).describe()).toEqual(strictSchema.describe())
	const foreignLanguage = Language.from({
		types: {
			foreign: Type.from({ compile: () => (() => valid('')) satisfies Validator<string> }),
		},
		codecs: {},
	})
	const invalidDescriptions: unknown[] = [
		null,
		{ type: 'missing' },
		{ type: 'strict', typo: true },
		{ type: 'strict', arguments: null },
		{ type: 'strict', rules: null },
		{ type: 'strict', label: 4 },
		{ type: 'strict', rules: [{ type: 'unknown' }] },
		{ type: 'strict', rules: [{ type: 'exact', arguments: ['wrong'] }] },
		{ type: 'strict', rules: [{ type: 'exact', arguments: [1, 'extra'] }] },
		{ type: 'configured', arguments: ['not a number'] },
		{ type: 'strict', rules: [{ type: 'exact', label: 'not supported' }] },
	]

	for (const description of invalidDescriptions) expect(() => strictLanguage.restore(description)).toThrow(PipeError)
	expect(() => strictLanguage.restore(foreignLanguage.compile().foreign().describe())).toThrow(PipeError)
	const rejectedRuleKeys: string[] = []
	for (const key of ['compile', 'describe', 'metadata', 'toString', 'constructor']) {
		try {
			Type.from({ rules: { [key]: minimumLength }, compile: () => (() => valid('')) satisfies Validator<string> })
		} catch (error) {
			expect(error).toBeInstanceOf(PipeError)
			rejectedRuleKeys.push(key)
		}
	}
	expect(rejectedRuleKeys).toEqual(['describe', 'metadata', 'toString', 'constructor'])

	let authoredCompileCalls = 0
	const countedType = Type.from({
		arguments: [Argument.schema()],
		compile: (child: Schema<unknown>) => {
			authoredCompileCalls += 1
			return ((value) => {
				const result = child.validate(value)
				return result.valid ? valid(value) : { valid: false, errors: result.errors }
			}) satisfies Validator<unknown>
		},
	})
	const countedPrimitiveType = Type.from({ compile: () => (() => valid('')) satisfies Validator<string> })
	const preflightLanguage = Language.from({ types: { counted: countedType, text: countedPrimitiveType }, codecs: {} })
	const validParent = preflightLanguage.compile().counted(preflightLanguage.compile().text())
	expect(authoredCompileCalls).toBe(1)
	authoredCompileCalls = 0
	const nestedPreflightLanguage = Language.from({
		types: { counted: countedType, text: countedPrimitiveType },
		codecs: {},
	})
	const invalidNestedDescription = {
		type: 'counted',
		arguments: [{ type: 'counted', arguments: [{ type: 'text', typo: true }] }],
	}
	expect(() => nestedPreflightLanguage.restore(invalidNestedDescription)).toThrow(PipeError)
	expect(authoredCompileCalls).toBe(0)
	const validNestedDescription = {
		type: 'counted',
		arguments: [{ type: 'counted', arguments: [{ type: 'text' }] }],
	}
	const validNested = nestedPreflightLanguage.restore(validNestedDescription)
	expect(authoredCompileCalls).toBe(2)
	expect(validNested).toBeInstanceOf(Schema)
	authoredCompileCalls = 0
	const nestedInvalidRule = {
		type: 'counted',
		arguments: [{ type: 'counted', arguments: [{ type: 'text' }] }],
		rules: [{ type: 'min', arguments: [1] }],
	}
	expect(() => preflightLanguage.restore(nestedInvalidRule)).toThrow(PipeError)
	expect(authoredCompileCalls).toBe(0)
	expect(validParent).toBeInstanceOf(Schema)
	const invalidFactoryLanguage = Language.from({
		types: {
			invalidFactory: Type.from({
				arguments: [Argument.number()],
				compile: (_number: number) => ({}) as never,
			}),
		},
		codecs: {},
	})
	expect(() => invoke(invalidFactoryLanguage.compile().invalidFactory, undefined, [1])).toThrow(PipeError)
})

it('preserves an authored exception by identity from Type, Rule, and nested checks', () => {
	const thrown = new Error('authored')
	const throwingType = Type.from({
		compile: () =>
			(() => {
				throw thrown
			}) satisfies Validator<unknown>,
	})
	let caught: unknown
	try {
		Language.from({ types: { throwing: throwingType }, codecs: {} })
			.compile()
			.throwing()
			.validate(null)
	} catch (error) {
		caught = error
	}
	expect(caught).toBe(thrown)

	const throwingRule = Rule.from({
		compile: () =>
			(() => {
				throw thrown
			}) satisfies Validator<string>,
	})
	type ThrowingRules = { throwingRule: typeof throwingRule }
	type ThrowingAuthoring = () => SchemaWithRules<Schema<string, ThrowingRules>, ThrowingRules>
	const throwingRuleType = Type.from<ThrowingAuthoring, ThrowingRules>({
		rules: { throwingRule },
		compile: () => (() => valid('')) satisfies Validator<string>,
	})
	const ruleSchema = Language.from({ types: { text: throwingRuleType }, codecs: {} })
		.compile()
		.text()
		.throwingRule()
	caught = undefined
	try {
		ruleSchema.validate('value')
	} catch (error) {
		caught = error
	}
	expect(caught).toBe(thrown)

	const throwingNested = Type.from({
		arguments: [Argument.schema()],
		compile: (child: Schema<unknown>) =>
			((value) => child.validate(value) as ValidationResult<string>) satisfies Validator<string>,
	})
	const checkSchema = Language.from({ types: { checked: throwingNested }, codecs: {} })
		.compile()
		.checked(
			Schema.from<unknown>('throwing', () => {
				throw thrown
			}),
		)
	caught = undefined
	try {
		checkSchema.validate('value')
	} catch (error) {
		caught = error
	}
	expect(caught).toBe(thrown)
})

it('validates submitted values without coercion, defaults, stripping, or mutation', () => {
	const strictValueType = Type.from({
		compile: (): Validator<unknown> => (value) =>
			value !== null &&
			typeof value === 'object' &&
			!Array.isArray(value) &&
			typeof (value as { count?: unknown }).count === 'number'
				? valid(value)
				: invalid('Expected numeric count'),
	})
	const schema = Language.from({ types: { strictValue: strictValueType }, codecs: {} })
		.compile()
		.strictValue()
	const noTransformType = Type.from({
		arguments: [Argument.number()],
		compile: (_number: number) => (() => invalid('no defaults')) satisfies Validator<unknown>,
	})
	const noTransform = Language.from({ types: { noTransform: noTransformType }, codecs: {} })
		.compile()
		.noTransform(123)
	const submitted = { count: 7, extra: 'retained' }
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: true, value: submitted })
	if (result.valid) expect(result.value).toBe(submitted)
	expect(submitted).toEqual({ count: 7, extra: 'retained' })
	expect(schema.validate({ count: '7' })).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['Expected numeric count'] }],
	})
	expect(noTransform.validate('unchanged')).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['no defaults'] }],
	})
	const invalidMetadata = types.text()
	expect(invalidMetadata.metadata({ label: 4 } as never).describe()).toEqual({ type: 'text', label: 4 })
	const invalidRule = types.text()
	expect(() => invoke(invalidRule.min, invalidRule, ['3', 'too short'])).toThrow(PipeError)

	const invalidRuleReturn = Rule.from({
		// @ts-expect-error malformed result is intentional for native runtime boundary coverage
		compile: () => false,
	})
	const invalidRuleType = Type.from({
		rules: { invalid: invalidRuleReturn },
		compile: () => (() => valid('')) satisfies Validator<string>,
	})
	const invalidRuleReturnSchema = Language.from({ types: { invalidRule: invalidRuleType }, codecs: {} })
		.compile()
		.invalidRule()
	expect(() => invoke(Reflect.get(invalidRuleReturnSchema, 'invalid'), invalidRuleReturnSchema, [])).toThrow(
		PipeError,
	)
	const invalidType = Type.from({ compile: () => 1 as never })
	expect('compile' in invalidType).toBe(false)
	expect(() =>
		Language.from({ types: { invalid: invalidType }, codecs: {} })
			.compile()
			.invalid(),
	).toThrow(PipeError)

	expectTypeOf<Infer<ReturnType<typeof types.text>>>().toEqualTypeOf<string>()
})

it('retains ordinary consumer typing and generic compiler runtime behavior', () => {
	const genericBox = Type.from<<Value>(child: Schema<Value>) => Schema<{ value: Value }>>({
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
	type TupleRules = { min: typeof minimumLength }
	type TupleAuthoring = <const Elements extends readonly Schema<unknown, unknown>[]>(
		elements: Elements,
	) => SchemaWithRules<
		Schema<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }, TupleRules>,
		TupleRules
	>
	const tupleType = Type.from<TupleAuthoring, TupleRules>({
		arguments: [Argument.list(Argument.schema())],
		rules: { min: minimumLength },
		compile:
			<const Elements extends readonly Schema<unknown, unknown>[]>(
				elements: Elements,
			): Validator<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }> =>
			(value) => {
				if (!Array.isArray(value)) return invalid('Expected a tuple')
				if (value.length !== elements.length) return invalid(`Expected exactly ${elements.length} items`)
				const errors = elements.flatMap((child, index) => {
					const result = child.validate(value[index])
					return result.valid ? [] : atPath(result.errors, index)
				})
				return errors.length === 0
					? valid(value as { -readonly [Index in keyof Elements]: Infer<Elements[Index]> })
					: { valid: false, errors: mergeErrors(errors) }
			},
	})
	const observedConfiguration: [string, number | undefined][] = []
	const configuredType = Type.from({
		arguments: [Argument.string(), Argument.optional(Argument.number())],
		compile: (label: string, count?: number) => {
			observedConfiguration.push([label, count])
			return (() => valid(label)) satisfies Validator<string>
		},
	})
	const language = Language.from({
		types: { text: textType, box: genericBox, tuple: tupleType, configured: configuredType },
		codecs: {},
	})
	const compiled = language.compile()
	const minimumText = compiled.text()
	expect(minimumText.validate('ok')).toEqual({ valid: true, value: 'ok' })
	const boxed = compiled.box(compiled.text())
	const tuple = compiled
		.tuple([compiled.text(), compiled.box(compiled.text())] as const)
		.metadata({ label: 'Tuple' })
		.min(1)
	const configured = compiled.configured('items', 4)
	const widenedChildren: Schema<string>[] = [compiled.text(), compiled.text()]
	const widenedTuple = compiled.tuple(widenedChildren)

	expectTypeOf<Parameters<typeof minimumText.min>>().toEqualTypeOf<[number, (string | undefined)?]>()
	expectTypeOf<typeof compiled.configured>().toEqualTypeOf<(label: string, count?: number) => Schema<string>>()
	expectTypeOf<Parameters<typeof compiled.configured>>().toEqualTypeOf<[string, (number | undefined)?]>()
	expectTypeOf<Infer<typeof boxed>>().toEqualTypeOf<{ value: string }>()
	expectTypeOf<Infer<typeof tuple>>().toEqualTypeOf<[string, { value: string }]>()
	expectTypeOf<Infer<typeof widenedTuple>>().toEqualTypeOf<string[]>()
	expectTypeOf<Infer<typeof configured>>().toEqualTypeOf<string>()
	expectTypeOf<Infer<Schema<unknown>>>().toEqualTypeOf<unknown>()
	expectTypeOf<Infer<Schema<never>>>().toEqualTypeOf<never>()
	expect(widenedTuple).toBeInstanceOf(Schema)
	expect(boxed).toBeInstanceOf(Schema)
	expectTypeOf<Infer<Schema<(value: string) => Date>>>().toEqualTypeOf<(value: string) => Date>()
	expect(observedConfiguration).toEqual([['items', 4]])
	expect(configured.describe()).toEqual({ type: 'configured', arguments: ['items', 4] })
	expect(tuple.describe()).toEqual({
		type: 'tuple',
		arguments: [[{ type: 'text' }, { type: 'box', arguments: [{ type: 'text' }] }]],
		rules: [{ type: 'min', arguments: [1] }],
		label: 'Tuple',
	})
	expect(tuple.validate(['text', { value: 'nested' }])).toMatchObject({ valid: true })
	expect(tuple.validate(['only one'])).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['Expected exactly 2 items'] }],
	})

	const numeric = Schema.from<number>('numeric', (value) =>
		typeof value === 'number' ? valid(value) : invalid('Expected number'),
	)
	const boolean = Schema.from<boolean>('boolean', (value) =>
		typeof value === 'boolean' ? valid(value) : invalid('Expected boolean'),
	)
	const tuple37Children = Array.from({ length: 37 }, (_, index) => {
		switch (index % 4) {
			case 0:
				return compiled.text()
			case 1:
				return numeric
			case 2:
				return compiled.box(compiled.text())
			default:
				return compiled.tuple([boolean, compiled.text()] as const)
		}
	})
	const tuple37Values = Array.from({ length: 37 }, (_, index) => {
		switch (index % 4) {
			case 0:
				return 'text'
			case 1:
				return 1
			case 2:
				return { value: 'text' }
			default:
				return [true, 'text']
		}
	})
	expect(compiled.tuple(tuple37Children).validate(tuple37Values)).toMatchObject({ valid: true })
	expectTypeOf<
		Infer<
			Schema<{
				readonly optional?: { readonly name: string; age: number }
				readonly tuple: readonly [string, number?, ...boolean[]]
			}>
		>
	>().toEqualTypeOf<{
		readonly optional?: { readonly name: string; age: number }
		readonly tuple: readonly [string, number?, ...boolean[]]
	}>()
})
