import { PipeError } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Language } from '../language/index.js'
import type { CompiledSchema, Schema } from '../schema/index.js'
import type { Validator } from '../shared.js'
import { Type } from '../type/index.js'
import { Rule } from './index.js'

it('contextually infers sync and async validator result discriminants and preserves return values', () => {
	const sync = Rule.from({
		arguments: [Argument.string()],
		compile: (suffix: string) => (value) =>
			typeof value === 'string' ? { valid: true, value: `${value}${suffix}` } : { valid: false, errors: [] },
	})
	const asyncRule = Rule.from({
		async: true,
		arguments: [Argument.string()],
		compile: (suffix: string) => async (value) =>
			typeof value === 'string'
				? { valid: true, value: await Promise.resolve(`${value}${suffix}`) }
				: { valid: false, errors: [] },
	})
	const schemas = Language.from({
		types: {
			text: Type.from({
				arguments: [Argument.string()],
				rules: { sync, asyncRule },
				compile: (suffix: string) => (value) => ({ valid: true, value: `${String(value)}${suffix}` }),
			}),
		},
		codecs: {},
	}).compile()
	expect(schemas.text('!').sync('!').async).toBe(false)
	expect(schemas.text('!').asyncRule('!').async).toBe(true)
})

it('binds typed arguments into a Schema compiler and describes private metadata', () => {
	const compile =
		(minimum: number, message?: string): Validator<string> =>
		(value) =>
			typeof value === 'string' && value.length >= minimum
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: [message ?? 'Too short'] }] }
	const minimumLength = Rule.from({
		label: 'Minimum length',
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		compile,
	})
	type Rules = { min: typeof minimumLength }
	type Authoring = () => CompiledSchema<Schema<string, Rules>>
	const text = Language.from({
		types: {
			text: Type.from<Authoring, Rules>({
				rules: { min: minimumLength },
				compile: () => (value: unknown) => ({ valid: true, value: value as string }),
			}),
		},
		codecs: {},
	}).compile()

	const inaccessibleCompiler = (): void => {
		// @ts-expect-error Rule compilers are only available through Language-created schemas.
		minimumLength.compile satisfies never
	}
	void inaccessibleCompiler
	expect('compile' in minimumLength).toBe(false)
	expectTypeOf<typeof compile>().toEqualTypeOf<(minimum: number, message?: string) => Validator<string>>()
	expect(typeof compile(3)).toBe('function')
	expect(text.text().min(3).validate('text')).toEqual({ valid: true, value: 'text' })
	expect(text.text().min(2, 'Small').validate('x')).toEqual({
		valid: false,
		errors: [{ path: [], messages: ['Small'] }],
	})
	expect(minimumLength.describe()).toEqual({
		label: 'Minimum length',
		arguments: [{ type: 'number' }, { type: 'optional', argument: { type: 'string' } }],
	})
	expect('arguments' in minimumLength).toBe(false)
	expect('label' in minimumLength).toBe(false)
})

it('rejects required Rule arguments following an optional one', () => {
	expect(() =>
		Rule.from({
			arguments: [Argument.optional(Argument.string()), Argument.number()],
			compile: () => (_value: unknown) => ({ valid: true, value: undefined }),
		}),
	).toThrow(PipeError)
})

it('rejects a non-validator returned by a Rule compiler', () => {
	const invalid = Rule.from({ compile: () => 1 as never })
	type Rules = { invalid: typeof invalid }
	type Authoring = () => CompiledSchema<Schema<string, Rules>>
	const language = Language.from({
		types: {
			text: Type.from<Authoring, Rules>({
				rules: { invalid },
				compile: () => (_value: unknown) => ({ valid: true, value: '' }),
			}),
		},
		codecs: {},
	})
	expect(() => language.compile().text().invalid()).toThrow(PipeError)
})

it('forwards supplied Rule arguments without runtime argument-count validation', () => {
	let observed: readonly unknown[] = []
	const rule = Rule.from({
		arguments: [Argument.number()],
		compile: (...args: [minimum: number]): Validator<string> => {
			observed = args
			return (value) => ({ valid: true, value: value as string })
		},
	})
	type Rules = { min: typeof rule }
	type Authoring = () => CompiledSchema<Schema<string, Rules>>
	const schema = Language.from({
		types: {
			text: Type.from<Authoring, Rules>({
				rules: { min: rule },
				compile: () => (value) => ({ valid: true, value: value as string }),
			}),
		},
		codecs: {},
	})
		.compile()
		.text()
	const compiled = Reflect.apply(schema.min, schema, [1, 'extra']) as Schema<string>
	expect(compiled.validate('text')).toEqual({ valid: true, value: 'text' })
	expect(observed).toEqual([1, 'extra'])
	Reflect.apply(schema.min, schema, [])
	expect(observed).toEqual([])
})
