import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Guarantee } from '../guarantee/index.js'
import { Language } from '../language/index.js'
import { Rule } from '../rule/index.js'
import type { Schema } from '../schema/index.js'
import type { SchemaWithRules } from '../schema/types.js'
import type { ValidationResult, Validator } from '../shared.js'
import { Type } from '../type/index.js'

function valid<Value>(value: Value): ValidationResult<Value> {
	return { valid: true, value }
}

function invalid(...messages: string[]): ValidationResult<never> {
	return { valid: false, errors: [{ path: [], messages }] }
}

it('infers readonly required/provided Rule tuples and compares them in that order', () => {
	const minimum = Rule.from({
		arguments: [Argument.number()],
		compile:
			(_length: number): Validator<string> =>
			() =>
				valid(''),
		guarantee: (required, provided) => {
			const requiredLength: number = required[0]
			const providedLength: number = provided[0]
			expectTypeOf<typeof required>().toEqualTypeOf<readonly [number]>()
			expectTypeOf<typeof provided>().toEqualTypeOf<readonly [number]>()
			return providedLength >= requiredLength
		},
	})

	expect(minimum).toBeInstanceOf(Rule)
	expect(minimum.guarantee?.([3], [5])).toBe(true)
	expect(minimum.guarantee?.([5], [3])).toBe(false)
})

it('retains optional tuple positions and the explicitly supplied undefined value', () => {
	const labelledMinimum = Rule.from({
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile:
			(_length: number, _label?: string): Validator<string> =>
			() =>
				valid(''),
		guarantee: (required, provided) => {
			expectTypeOf<typeof required>().toEqualTypeOf<readonly [number, (string | undefined)?]>()
			expectTypeOf<typeof provided>().toEqualTypeOf<readonly [number, (string | undefined)?]>()
			return provided[0] >= required[0] && provided[1] === required[1]
		},
	})

	expect(labelledMinimum.guarantee?.([3], [5])).toBe(true)
	expect(labelledMinimum.guarantee?.([3, undefined], [5, undefined])).toBe(true)
	expect(labelledMinimum.guarantee?.([3, 'required'], [5, 'different'])).toBe(false)
})

it('requires an explicit no-argument proof and never treats an absent callback as success', () => {
	const proved = Rule.from({
		compile: (): Validator<string> => () => valid(''),
		guarantee: () => true,
	})
	const unproved = Rule.from({ compile: (): Validator<string> => () => valid('') })

	expect(proved.guarantee?.([], [])).toBe(true)
	expect(unproved.guarantee).toBeUndefined()
})

it('applies required Rule proofs by key and definition, preserving repeated applications', () => {
	const minimum = Rule.from({
		arguments: [Argument.number()],
		compile:
			(_length: number): Validator<string> =>
			() =>
				valid(''),
		guarantee: (required, provided) => provided[0] >= required[0],
	})
	type Rules = { min: typeof minimum }
	type Text = () => SchemaWithRules<Schema<string, Rules>, Rules>
	const text = Type.from<Text, Rules>({
		rules: { min: minimum },
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
		guarantee: Guarantee.compare(() => true),
	})
	const s = Language.from({ text }).compile()

	expect(s.text().min(3).guarantee(s.text().min(5))).toBe(true)
	expect(s.text().min(5).guarantee(s.text().min(3))).toBe(false)
	expect(s.text().min(3).guarantee(s.text())).toBe(false)
	expect(s.text().guarantee(s.text().min(3))).toBe(true)
	expect(s.text().min(3).min(5).guarantee(s.text().min(4))).toBe(false)
	expect(s.text().min(3).min(5).guarantee(s.text().min(4).min(6))).toBe(true)
})

it('rejects invalid Rule guarantee authoring at compile time', () => {
	function invalidDefinitions() {
		Rule.from({
			compile: (): Validator<string> => () => valid(''),
			// @ts-expect-error A Rule takes a bare comparison callback, not a Type domain descriptor.
			guarantee: Guarantee.domain(() => ['value']),
		})
		Rule.from({
			arguments: [Argument.number()],
			compile:
				(_length: number): Validator<string> =>
				() =>
					valid(''),
			// @ts-expect-error Rule guarantee tuples follow the declared numeric argument descriptor.
			guarantee: (required: readonly [string], provided: readonly [string]) => required[0] === provided[0],
		})
		Rule.from({
			compile: (): Validator<string> => () => valid(''),
			// @ts-expect-error Rule guarantees return booleans.
			guarantee: () => 'proved',
		})
		Rule.from({
			compile: (): Validator<string> => () => valid(''),
			// @ts-expect-error A Rule callback receives two tuples, not a Type Guarantee descriptor.
			guarantee: Guarantee.compare(() => true),
		})
	}
	void invalidDefinitions
})
