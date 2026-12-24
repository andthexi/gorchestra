import { PipeError } from 'valleyed'
import { expect, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Rule } from '../rule/index.js'
import type { CompiledSchema, Schema } from '../schema/index.js'
import type { Validator } from '../shared.js'
import { Language } from './index.js'
import { invalid, invoke, language, types, valid, Type } from './test-shared.js'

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
	type OptionalAuthoring = (required: number, optional?: string) => Schema<undefined>
	const optional = Type.from<OptionalAuthoring>({
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile: function (...args: [number, optional?: string]): Validator<undefined> {
			observedArguments.push(args)
			return (_input: unknown) => ({ valid: true, value: undefined })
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
	expect(Argument.list(Argument.optional(Argument.string())).describe()).toEqual({
		type: 'list',
		argument: { type: 'optional', argument: { type: 'string' } },
	})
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
	expect(Object.is(observedRecord?.keep, -0)).toBe(false)
	expect(observedEnabled).toBe(false)
	expect(originalRecord).toEqual({ keep: -0, omit: undefined })
	expect(configured.describe()).toEqual({
		type: 'configured',
		arguments: [{ keep: 0, omit: undefined }, 'enabled', false],
	})
	expect(configuredLanguage.restore(JSON.parse(JSON.stringify(configured.describe()))).describe()).toEqual(
		configured.describe(),
	)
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
	type NoArgumentAuthoring = () => CompiledSchema<Schema<string, EmptyRules>>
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
