import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Rule } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import type { Infer } from '../schema/types.js'
import type { ValidationError } from '../shared.js'
import { Type } from '../type/index.js'
import { Language } from './index.js'

function validateChild<Value>(schema: Schema<Value>, value: unknown): ReturnType<Schema<Value>['validate']> {
	return Reflect.apply(Reflect.get(schema, 'validate'), schema, [value])
}

const minimumLength = new Rule({
	arguments: [Argument.number(), Argument.optional(Argument.string())],
	validate: (value: string, [minimum, message]) => (value.length >= (minimum ?? 0) ? true : (message ?? 'Too short')),
})

const textType = Type.primitive({
	rules: { min: minimumLength },
	validate: (value: string) => (typeof value === 'string' ? true : 'Expected text'),
})

const listType = Type.composite({
	arguments: [Argument.schema()],
	validate: (value: readonly unknown[]) => (Array.isArray(value) ? true : 'Expected a list'),
	factory:
		(create) =>
		<Value>(element: Schema<Value>) =>
			create<readonly Value[]>((context) => {
				const value = context.value
				const collect = (errors: Parameters<typeof context.collectErrors>[0], segment: number) =>
					context.collectErrors(errors, segment)
				for (const [index, item] of (value as readonly unknown[]).entries()) {
					const validation = validateChild(element, item)
					if (!validation.valid) collect(validation.errors, index)
				}
				return true
			}),
})

const boxType = Type.composite({
	arguments: [Argument.schema()],
	validate: (value: { value: unknown }) =>
		value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'value')
			? true
			: 'Expected a box',
	factory:
		(create) =>
		<Value>(child: Schema<Value>) =>
			create<{ value: Value }>((context) => {
				const value = context.value
				const collect = (errors: Parameters<typeof context.collectErrors>[0], segment: string) =>
					context.collectErrors(errors, segment)
				const result = validateChild(child, (value as { value: unknown }).value)
				if (!result.valid) collect(result.errors, 'value')
				return true
			}),
})

const language = new Language({ text: textType, list: listType, box: boxType })
const types = language.compile()

type NestedValue = Infer<ReturnType<typeof types.box>>

it('validates through a nested generic Language and round-trips its public description', () => {
	const schema = types.box(types.list(types.text().min(2, 'Text is too short')))
	const submitted: NestedValue = { value: ['Ada', ''] }
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: false, errors: [{ path: ['value', 1], messages: ['Text is too short'] }] })
	expectTypeOf<Infer<typeof schema>>().toEqualTypeOf<{ value: readonly string[] }>()

	const description = schema.describe()
	const restored = language.restore(JSON.parse(JSON.stringify(description)) as unknown)

	expect(restored).toBeInstanceOf(Schema)
	expect(restored.describe()).toEqual(description)
	expect(restored.validate(submitted)).toEqual(result)
})

it('returns the submitted value identity after successful validation', () => {
	const schema = types.box(types.list(types.text()))
	const submitted = { value: ['Ada'] }
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: true, value: submitted })
	if (result.valid) expect(result.value).toBe(submitted)
})

it('propagates an authored thrown value unchanged', () => {
	const thrown = new Error('authored failure')
	const throwingLanguage = new Language({
		throwing: Type.primitive<unknown>({
			validate: () => {
				throw thrown
			},
		}),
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

it('describes all argument descriptors and normalizes only authored configuration', () => {
	const descriptors = [
		Argument.string({ label: 'Text' }),
		Argument.number(),
		Argument.boolean(),
		Argument.schema(),
		Argument.optional(Argument.string()),
		Argument.optional(Argument.list(Argument.string())),
		Argument.record(Argument.number()),
		Argument.list(Argument.string()),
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
	])
	expect(() => {
		Reflect.apply(Argument.list.bind(Argument), Argument, [Argument.optional(Argument.string())])
	}).toThrow(PipeError)
	expect(() => Argument.number({ label: 4 } as never)).toThrow(PipeError)
	expect(() => {
		new Rule({
			arguments: [Argument.optional(Argument.string()), Argument.number()],
			validate: (_value: unknown) => true,
		})
	}).toThrow(PipeError)
	expect(() => {
		Type.primitive({
			arguments: [Argument.optional(Argument.string()), Argument.number()],
			validate: (_value: unknown) => true,
		})
	}).toThrow(PipeError)

	let observedRecord: Record<string, number | undefined> | undefined
	let observedEnabled: boolean | undefined
	const configurationType = Type.composite({
		arguments: [
			Argument.record(Argument.optional(Argument.number())),
			Argument.optional(Argument.string()),
			Argument.optional(Argument.boolean()),
		],
		validate: (_value: unknown) => true,
		factory: (create) => (record: Record<string, number | undefined>, _message?: string, enabled?: boolean) => {
			observedRecord = record
			observedEnabled = enabled
			return create<unknown>(() => true)
		},
	})
	const configuredLanguage = new Language({ configured: configurationType })
	const originalRecord = { keep: -0, omit: undefined }
	const configured = configuredLanguage.compile().configured(originalRecord, 'enabled', false)

	expect(observedRecord).toEqual({ keep: 0 })
	expect(Object.is(observedRecord?.keep, -0)).toBe(false)
	expect(observedEnabled).toBe(false)
	expect(originalRecord).toEqual({ keep: -0, omit: undefined })
	expect(configured.describe()).toEqual({ type: 'configured', arguments: [{ keep: 0 }, 'enabled', false] })
	expect(configuredLanguage.restore(JSON.parse(JSON.stringify(configured.describe()))).describe()).toEqual(
		configured.describe(),
	)
	expect(() => {
		Reflect.apply(configuredLanguage.compile().configured, undefined, [{ bad: 'not a number' }])
	}).toThrow(PipeError)
	expect(() => {
		Reflect.apply(configuredLanguage.compile().configured, undefined, [{ keep: 1, omit: 'wrong' }])
	}).toThrow(PipeError)
	expect(() => {
		Reflect.apply(configuredLanguage.compile().configured, undefined, [{ ok: 1 }, 'first', false, 'extra'])
	}).toThrow(PipeError)
	const unchangedRecord = { count: 3 }
	let forwardedRecord: Record<string, number> | undefined
	const identityConfigType = Type.composite({
		arguments: [Argument.record(Argument.number())],
		validate: (_value: unknown) => true,
		factory: (create) => (record: Record<string, number>) => {
			forwardedRecord = record
			return create<unknown>(() => true)
		},
	})
	new Language({ identityConfig: identityConfigType }).compile().identityConfig(unchangedRecord)
	expect(forwardedRecord).toBe(unchangedRecord)

	let trailingOptional: string | undefined = 'not called'
	const trailingOptionalType = Type.composite({
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		validate: (_value: unknown) => true,
		factory: (create) => (_required: number, optional?: string) => {
			trailingOptional = optional
			return create<unknown>(() => true)
		},
	})
	const trailingOptionalLanguage = new Language({ trailingOptional: trailingOptionalType })
	const normalized = trailingOptionalLanguage.compile().trailingOptional(4, undefined)

	expect(trailingOptional).toBeUndefined()
	expect(normalized.describe()).toEqual({ type: 'trailingOptional', arguments: [4] })

	const optionalRuleSchema = types.text().min(2, undefined)
	expect(optionalRuleSchema.describe()).toEqual({ type: 'text', rules: [{ type: 'min', arguments: [2] }] })
	expect(optionalRuleSchema.validate('')).toEqual({ valid: false, errors: [{ path: [], messages: ['Too short'] }] })
	const invalidRuleSchema = types.text()
	expect(() => {
		Reflect.apply(invalidRuleSchema.min, invalidRuleSchema, ['not a number'])
	}).toThrow(PipeError)

	let observedNested: readonly Record<string, number | undefined>[] | undefined
	const nestedConfigurationType = Type.composite({
		arguments: [Argument.list(Argument.record(Argument.optional(Argument.number())))],
		validate: (_value: unknown) => true,
		factory: (create) => (items: readonly Record<string, number | undefined>[]) => {
			observedNested = items
			return create<unknown>(() => true)
		},
	})
	const nestedConfigurationLanguage = new Language({ nested: nestedConfigurationType })
	const nestedConfigurationSource = [{ zero: -0, omit: undefined }]
	const nestedConfiguration = nestedConfigurationLanguage.compile().nested(nestedConfigurationSource)
	expect(observedNested?.[0]?.zero).toBe(0)
	expect(Object.is(observedNested?.[0]?.zero, -0)).toBe(false)
	expect(nestedConfigurationSource).toEqual([{ zero: -0, omit: undefined }])
	expect(nestedConfiguration.describe()).toEqual({ type: 'nested', arguments: [[{ zero: 0 }]] })

	const emptyContainerType = Type.composite({
		arguments: [Argument.list(Argument.string()), Argument.record(Argument.number())],
		validate: (_value: unknown) => true,
		factory: (create) => (_items: readonly string[], _fields: Record<string, number>) =>
			create<unknown>(() => true),
	})
	const emptyContainerSchema = new Language({ empty: emptyContainerType }).compile().empty([], {})
	expect(emptyContainerSchema.describe()).toEqual({ type: 'empty', arguments: [[], {}] })

	const noArgumentType = Type.primitive({
		rules: { check: new Rule({ validate: (_value: string) => true }) },
		validate: (value: string) => (typeof value === 'string' ? true : 'Expected text'),
	})
	const noArgumentLanguage = new Language({ noArgument: noArgumentType })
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

it('orders type, composite, and Rule checks and groups root messages without loss', () => {
	const order: string[] = []
	const first = new Rule({
		validate: (_value: string) => {
			order.push('first')
			return 'same'
		},
	})
	const second = new Rule({
		validate: (_value: string) => {
			order.push('second')
			return 'same'
		},
	})
	const orderedType = Type.composite({
		rules: { first, second },
		validate: (value: string) => {
			order.push('type')
			return typeof value === 'string' ? true : 'not text'
		},
		factory: (create) => () =>
			create<string>((_context) => {
				order.push('composite')
				return true
			}),
	})
	const ordered = new Language({ ordered: orderedType }).compile().ordered().first().second()
	const validation = ordered.validate('x')
	expect(validation).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['same', 'same'] }],
	})
	expect(order).toEqual(['type', 'composite', 'first', 'second'])

	order.length = 0
	expect(ordered.validate(42)).toEqual({ valid: false, errors: [{ path: [], messages: ['not text'] }] })
	expect(order).toEqual(['type'])

	const rootRule = new Rule({ validate: (_value: string) => 'root rule' })
	const rootType = Type.primitive({
		rules: { rootRule },
		validate: (value: string) => (typeof value === 'string' ? true : 'Expected text'),
	})
	const rootSchema = new Language({ root: rootType }).compile().root().rootRule()
	expect(rootSchema.validate('x')).toEqual({ valid: false, errors: [{ path: [], messages: ['root rule'] }] })
	const groupedRoot = rootSchema.rootRule().rootRule()
	expect(groupedRoot.validate('x')).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['root rule', 'root rule', 'root rule'] }],
	})
	const collectedSchema = Type.composite({
		arguments: [Argument.schema()],
		validate: (_value: unknown) => true,
		factory: (create) => (child: Schema<unknown>) =>
			create<unknown>((context) => {
				const initial: ValidationError[] = [
					{ path: ['child'], messages: ['first', 'first'] },
					{ path: ['child', 0], messages: ['second'] },
				]
				const snapshot = structuredClone(initial)
				context.collectErrors(initial, 'outer')
				context.collectErrors(initial, 'outer')
				expect(initial).toEqual(snapshot)
				const selected = child.validate(context.value)
				if (selected.valid) return true
				context.collectErrors(selected.errors, 0)
				context.collectErrors(selected.errors, '0')
				context.collectErrors([{ path: [], messages: ['same'] }], '0')
				return true
			}),
	})
	const collected = new Language({ collected: collectedSchema })
		.compile()
		.collected(types.text().min(2, 'same').min(2, 'same'))
	const repeatedCollection = collected.validate('')
	let collectedContextKeys: string[] = []
	const uncollectedAlternative = Type.composite({
		arguments: [Argument.schema()],
		validate: (_value: unknown) => true,
		factory: (create) => (child: Schema<unknown>) =>
			create<unknown>((context) => {
				const failure = child.validate(context.value)
				if (!failure.valid) void failure.errors
				return true
			}),
	})
	const uncollected = new Language({ uncollected: uncollectedAlternative })
		.compile()
		.uncollected(types.text().min(2, 'ignored'))
	expect(uncollected.validate('')).toEqual({ valid: true, value: '' })
	const contextShapeType = Type.composite({
		validate: (_value: unknown) => true,
		factory: (create) => () =>
			create<unknown>((context) => {
				collectedContextKeys = Object.keys(context).sort()
				const supplied: ValidationError[] = [{ path: ['inner'], messages: ['nested'] }]
				const before = structuredClone(supplied)
				context.collectErrors(supplied, 'outer')
				context.collectErrors(supplied, 'outer')
				expect(supplied).toEqual(before)
				return true
			}),
	})
	const contextShape = new Language({ contextShape: contextShapeType }).compile().contextShape()
	expect(contextShape.validate('value')).toEqual({
		valid: false,
		errors: [{ path: ['outer', 'inner'], messages: ['nested', 'nested'] }],
	})
	expect(collectedContextKeys).toEqual(['collectErrors', 'value'])
	expect(repeatedCollection).toEqual({
		valid: false,
		errors: [
			{ path: ['outer', 'child'], messages: ['first', 'first', 'first', 'first'] },
			{ path: ['outer', 'child', 0], messages: ['second', 'second'] },
			{ path: [0], messages: ['same', 'same'] },
			{ path: ['0'], messages: ['same', 'same', 'same'] },
		],
	})
	expect(collected.validate('')).toEqual({
		valid: false,
		errors: [
			{ path: ['outer', 'child'], messages: ['first', 'first', 'first', 'first'] },
			{ path: ['outer', 'child', 0], messages: ['second', 'second'] },
			{ path: [0], messages: ['same', 'same'] },
			{ path: ['0'], messages: ['same', 'same', 'same'] },
		],
	})
})

it('validates mixed record/list/box composition with typed paths and optional-record omission', () => {
	const recordType = Type.composite({
		arguments: [Argument.record(Argument.optional(Argument.schema()))],
		validate: (value: unknown) =>
			value !== null && typeof value === 'object' && !Array.isArray(value) ? true : 'Expected a record',
		factory: (create) => (fields: Record<string, Schema<unknown> | undefined>) =>
			create<Record<string, unknown>>((context) => {
				const value = context.value as Record<string, unknown>
				for (const [key, field] of Object.entries(fields)) {
					if (field === undefined) continue
					const result = validateChild(field, value[key])
					if (!result.valid) context.collectErrors(result.errors, key)
				}
				return true
			}),
	})
	const listType = Type.composite({
		arguments: [Argument.schema()],
		validate: (value: unknown) => (Array.isArray(value) ? true : 'Expected a list'),
		factory: (create) => (child: Schema<unknown>) =>
			create<readonly unknown[]>((context) => {
				for (const [index, item] of (context.value as readonly unknown[]).entries()) {
					const result = validateChild(child, item)
					if (!result.valid) context.collectErrors(result.errors, index)
				}
				return true
			}),
	})
	const boxType = Type.composite({
		arguments: [Argument.schema()],
		validate: (value: unknown) =>
			value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'value')
				? true
				: 'Expected a box',
		factory: (create) => (child: Schema<unknown>) =>
			create<{ value: unknown }>((context) => {
				const result = validateChild(child, (context.value as { value: unknown }).value)
				if (!result.valid) context.collectErrors(result.errors, 'value')
				if (!result.valid) context.collectErrors([{ path: [], messages: ['box rejected'] }], 'value')
				return true
			}),
	})
	const mixedLanguage = new Language({ text: textType, record: recordType, list: listType, box: boxType })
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

	const restored = mixedLanguage.restore(JSON.parse(JSON.stringify(nested.describe())) as unknown)
	expect(restored.describe()).toEqual(nested.describe())
	expect(restored.validate(submitted)).toEqual(nested.validate(submitted))
})

it('checks exact tuple lengths and reports failing children at numeric indexes', () => {
	const tupleType = Type.composite({
		arguments: [Argument.list(Argument.schema())],
		validate: (value: unknown) => (Array.isArray(value) ? true : 'Expected a tuple'),
		factory: (create) => (children: readonly Schema<unknown>[]) =>
			create<readonly unknown[]>((context) => {
				const value = context.value as readonly unknown[]
				if (value.length !== children.length) return `Expected exactly ${children.length} items`
				for (const [index, child] of children.entries()) {
					const result = validateChild(child, value[index])
					if (!result.valid) context.collectErrors(result.errors, index)
				}
				return true
			}),
	})
	const tupleLanguage = new Language({ text: textType, tuple: tupleType })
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
			const invalid: unknown[] = [...value]
			invalid[length - 1] = 42
			expect(tuple.validate(invalid)).toEqual({
				valid: false,
				errors: [{ path: [length - 1], messages: ['Expected text'] }],
			})
		}
	}
})

it('rejects malformed descriptors, configuration, and strict mismatched ASTs with PipeError', () => {
	const configuredType = Type.composite({
		arguments: [Argument.number()],
		validate: (_value: unknown) => true,
		factory: (create) => (_number: number) => create<unknown>(() => true),
	})
	const strictType = Type.primitive({
		rules: { exact: new Rule({ arguments: [Argument.number()], validate: (_value: string) => true }) },
		validate: (value: string) => (typeof value === 'string' ? true : 'Expected text'),
	})
	const strictLanguage = new Language({ configured: configuredType, strict: strictType })
	const strictSchema = strictLanguage.compile().strict().exact(3)
	expect(strictLanguage.restore(strictSchema.describe()).describe()).toEqual(strictSchema.describe())
	const foreignLanguage = new Language({ foreign: Type.primitive({ validate: (_value: string) => true }) })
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
	expect(() => {
		Reflect.apply(strictLanguage.compile().configured, undefined, [])
	}).toThrow(PipeError)
	expect(() => {
		Reflect.apply(strictLanguage.compile().configured, undefined, ['wrong'])
	}).toThrow(PipeError)

	const rejectedRuleKeys: string[] = []
	for (const key of ['validate', 'describe', 'metadata', 'toString', 'constructor']) {
		try {
			Type.primitive({ rules: { [key]: minimumLength }, validate: (_value: string) => true })
		} catch (error) {
			expect(error).toBeInstanceOf(PipeError)
			rejectedRuleKeys.push(key)
		}
	}
	expect(rejectedRuleKeys).toEqual(['validate', 'describe', 'metadata', 'toString', 'constructor'])

	const malformedSchema = new Schema<unknown>(() => false as never)
	expect(() => malformedSchema.validate('x')).toThrow(PipeError)
	let authoredFactoryCalls = 0
	const countedFactoryType = Type.composite({
		arguments: [Argument.schema()],
		validate: (_value: unknown) => true,
		factory: (create) => (child: Schema<unknown>) => {
			authoredFactoryCalls += 1
			return create<unknown>((context) => {
				const result = child.validate(context.value)
				if (!result.valid) context.collectErrors(result.errors)
				return true
			})
		},
	})
	const countedPrimitiveType = Type.primitive({ validate: (_value: string) => true })
	const preflightLanguage = new Language({ counted: countedFactoryType, text: countedPrimitiveType })
	const validParent = preflightLanguage.compile().counted(preflightLanguage.compile().text())
	expect(authoredFactoryCalls).toBe(1)
	authoredFactoryCalls = 0
	const nestedPreflightLanguage = new Language({ counted: countedFactoryType, text: countedPrimitiveType })
	const invalidNestedDescription = {
		type: 'counted',
		arguments: [{ type: 'counted', arguments: [{ type: 'text', typo: true }] }],
	}
	expect(() => nestedPreflightLanguage.restore(invalidNestedDescription)).toThrow(PipeError)
	expect(authoredFactoryCalls).toBe(0)
	const validNestedDescription = {
		type: 'counted',
		arguments: [{ type: 'counted', arguments: [{ type: 'text' }] }],
	}
	const validNested = nestedPreflightLanguage.restore(validNestedDescription)
	expect(authoredFactoryCalls).toBe(2)
	expect(validNested).toBeInstanceOf(Schema)
	authoredFactoryCalls = 0
	const nestedInvalidRule = {
		type: 'counted',
		arguments: [{ type: 'counted', arguments: [{ type: 'text' }] }],
		rules: [{ type: 'min', arguments: [1] }],
	}
	expect(() => preflightLanguage.restore(nestedInvalidRule)).toThrow(PipeError)
	expect(authoredFactoryCalls).toBe(0)
	expect(validParent).toBeInstanceOf(Schema)
	const invalidFactoryLanguage = new Language({
		invalidFactory: Type.composite({
			arguments: [Argument.number()],
			validate: (_value: unknown) => true,
			factory: (_create) => (() => ({})) as never,
		}),
	})
	expect(() => Reflect.apply(invalidFactoryLanguage.compile().invalidFactory, undefined, [1])).toThrow(PipeError)
})

it('preserves an authored exception by identity from Type, Rule, and composite checks', () => {
	const thrown = new Error('authored')
	const throwingType = Type.primitive<unknown>({
		validate: () => {
			throw thrown
		},
	})
	let caught: unknown
	try {
		new Language({ throwing: throwingType }).compile().throwing().validate(null)
	} catch (error) {
		caught = error
	}
	expect(caught).toBe(thrown)

	const throwingRule = new Rule<string>({
		validate: () => {
			throw thrown
		},
	})
	const ruleSchema = new Language({
		text: Type.primitive({ rules: { throwingRule }, validate: (_value: string) => true }),
	})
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

	const throwingCheck = Type.composite({
		validate: (_value: unknown) => true,
		factory: (create) => () =>
			create<string>(() => {
				throw thrown
			}),
	})
	const checkSchema = new Language({ checked: throwingCheck }).compile().checked()
	caught = undefined
	try {
		checkSchema.validate('value')
	} catch (error) {
		caught = error
	}
	expect(caught).toBe(thrown)
})

it('validates submitted values without coercion, defaults, stripping, or mutation', () => {
	const strictValueType = Type.primitive({
		validate: (value: unknown) =>
			value !== null &&
			typeof value === 'object' &&
			!Array.isArray(value) &&
			typeof (value as { count?: unknown }).count === 'number'
				? true
				: 'Expected numeric count',
	})
	const schema = new Language({ strictValue: strictValueType }).compile().strictValue()
	const noTransformType = Type.composite({
		arguments: [Argument.number()],
		validate: (_value: unknown) => true,
		factory: (create) => (_number: number) => create<unknown>(() => 'no defaults'),
	})
	const noTransform = new Language({ noTransform: noTransformType }).compile().noTransform(123)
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
	expect(() => invalidMetadata.metadata({ label: 4 } as never)).toThrow(PipeError)
	const invalidRule = types.text()
	expect(() => {
		Reflect.apply(invalidRule.min, invalidRule, ['3', 'too short'])
	}).toThrow(PipeError)
	const invalidRuleReturn = new Rule({ validate: (_value: string) => false as never })
	const invalidRuleReturnSchema = new Language({
		invalidRule: Type.primitive({ rules: { invalid: invalidRuleReturn }, validate: (_value: string) => true }),
	})
		.compile()
		.invalidRule()
		.invalid()
	expect(() => invalidRuleReturnSchema.validate('x')).toThrow(PipeError)
	const invalidTypeReturnSchema = new Language({
		invalidType: Type.primitive({ validate: (_value: string) => 1 as never }),
	})
		.compile()
		.invalidType()
	expect(() => invalidTypeReturnSchema.validate('x')).toThrow(PipeError)

	expectTypeOf<Infer<ReturnType<typeof types.text>>>().toEqualTypeOf<string>()
})
