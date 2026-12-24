import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Language } from '../language/index.js'
import { Rule } from '../rule/index.js'
import type { Schema } from '../schema/index.js'
import type { SchemaWithRules } from '../schema/types.js'
import type { Validator } from '../shared.js'
import { Type } from './index.js'

const minimumItems = Rule.from({
	arguments: [Argument.number()],
	compile:
		(minimum: number): Validator<readonly unknown[]> =>
		(value) =>
			Array.isArray(value) && value.length >= minimum
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Too few items'] }] },
})
type ListRules = { min: typeof minimumItems }
type ListAuthoring = <Value>(child: Schema<Value>) => SchemaWithRules<Schema<Value[]>, ListRules>
const listType = Type.from<ListAuthoring, ListRules>({
	arguments: [Argument.schema()],
	rules: { min: minimumItems },
	compile:
		<Value>(child: Schema<Value>): Validator<Value[]> =>
		(value) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Not a list'] }] }
			for (const [index, item] of value.entries()) {
				const checked = child.validate(item)
				if (!checked.valid)
					return {
						valid: false,
						errors: checked.errors.map(({ path, messages }) => ({ path: [index, ...path], messages })),
					}
			}
			return { valid: true, value: value as Value[] }
		},
})
const numberType = Type.from({
	compile: (): Validator<number> => (value) =>
		typeof value === 'number'
			? { valid: true, value }
			: { valid: false, errors: [{ path: [], messages: ['Not a number'] }] },
})

it('preserves direct, Language and nested list values through Rule chaining', () => {
	const s = Language.from({ types: { list: listType, number: numberType }, codecs: {} }).compile()
	const numbers = s.list(s.number()).min(2)
	const direct = Language.from({ types: { list: listType, number: numberType }, codecs: {} })
		.compile()
		.list(s.number())
		.min(2)
	const nested = s.list(numbers).min(1)
	expectTypeOf(numbers).toExtend<Schema<number[]>>()
	expectTypeOf(direct).toExtend<Schema<number[]>>()
	expectTypeOf(nested).toExtend<Schema<number[][]>>()
	const input = [1, 2]
	const checked = numbers.validate(input)
	expect(checked).toEqual({ valid: true, value: input })
	if (checked.valid) expect(checked.value).toBe(input)
	expect(numbers.min(3).validate([1])).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['Too few items', 'Too few items'] }],
	})
	expect(numbers.validate(['bad'])).toEqual({ valid: false, errors: [{ path: [0], messages: ['Not a number'] }] })
	expect(numbers.describe()).toEqual({
		type: 'list',
		arguments: [{ type: 'number' }],
		rules: [{ type: 'min', arguments: [2] }],
	})
	expect(s.list(s.number()).describe()).toEqual({ type: 'list', arguments: [{ type: 'number' }] })
	expect('compile' in listType).toBe(false)
	const inaccessibleCompiler = (): void => {
		// @ts-expect-error Type compilers are only available through Language-created factories.
		listType.compile satisfies never
	}
	void inaccessibleCompiler
})

it('keeps former internal operation names available as Rule methods', () => {
	const rule = Rule.from({ compile: () => (value: unknown) => ({ valid: true, value: value as string }) })
	type Rules = { bind: typeof rule; applyRule: typeof rule }
	type Authoring = () => SchemaWithRules<Schema<string>, Rules>
	const type = Type.from<Authoring, Rules>({
		rules: { bind: rule, applyRule: rule },
		compile: () => (value: unknown) => ({ valid: true, value: value as string }),
	})
	const s = Language.from({ types: { text: type }, codecs: {} }).compile()
	expect(s.text().bind().describe()).toEqual({ type: 'text', rules: [{ type: 'bind' }] })
	expect(s.text().applyRule().describe()).toEqual({ type: 'text', rules: [{ type: 'applyRule' }] })
})

it('forwards supplied arguments without runtime argument-count validation', () => {
	let observed: readonly unknown[] = []
	const type = Type.from({
		arguments: [Argument.number()],
		compile: (...args: [value: number]): Validator<number> => {
			observed = args
			const [value] = args
			return () => ({ valid: true, value })
		},
	})
	const factory = Language.from({ types: { number: type }, codecs: {} }).compile().number
	const compiled = Reflect.apply(factory, undefined, [1, 'extra']) as Schema<number>
	expect(compiled.validate(1)).toEqual({ valid: true, value: 1 })
	expect(observed).toEqual([1, 'extra'])
	Reflect.apply(factory, undefined, [])
	expect(observed).toEqual([])
	const invalidRegistry = (): void => {
		// @ts-expect-error Language registries require actual Type instances.
		Language.from({ types: { fake: { describe: () => ({}) } }, codecs: {} })
	}
	void invalidRegistry
})
