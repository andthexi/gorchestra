import { PipeError } from 'valleyed'
import { expect, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Rule } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import type { CompiledSchema } from '../schema/types.js'
import type { Validator } from '../shared.js'
import { Language } from './index.js'
import { invalid, invoke, language, minimumLength, valid, Type } from './test-shared.js'

it('returns native Valleyed PipeError for a description that does not match the language', () => {
	let caught: unknown

	try {
		language.restore({ type: 'missing' })
	} catch (error) {
		caught = error
	}

	expect(caught).toBeInstanceOf(PipeError)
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
	type StrictAuthoring = () => CompiledSchema<Schema<string, StrictRules>>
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
