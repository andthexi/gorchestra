import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Schema } from '../schema/index.js'
import type { CompiledSchema, Infer } from '../schema/types.js'
import type { Validator } from '../shared.js'
import { Language } from './index.js'
import { atPath, invalid, mergeErrors, minimumLength, textType, types, valid, Type } from './test-shared.js'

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
	) => CompiledSchema<
		Schema<
			{
				-readonly [Index in keyof Elements]: Infer<Elements[Index]>
			},
			TupleRules
		>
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
