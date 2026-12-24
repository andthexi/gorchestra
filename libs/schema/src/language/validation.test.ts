import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Rule } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import type { CompiledSchema } from '../schema/index.js'
import type { Infer } from '../schema/types.js'
import type { ValidationResult, Validator } from '../shared.js'
import { Language } from './index.js'
import { atPath, invalid, invoke, mergeErrors, textType, types, valid, Type } from './test-shared.js'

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
	type ThrowingAuthoring = () => CompiledSchema<Schema<string, ThrowingRules>>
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
	expect(() => invalidMetadata.metadata({ label: 4 } as never)).toThrow(PipeError)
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
