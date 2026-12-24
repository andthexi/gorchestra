import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { Infer, SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { arrayIndexValue, arrayWithOutputs } from '../shared/array-output.js'
import type { ArrayDescriptors } from '../shared/array-output.js'

export const tupleType = Type.from<
	<const Elements extends readonly Schema<unknown, unknown>[]>(
		elements: Elements,
	) => SchemaWithRules<
		Schema<
			{
				-readonly [Index in keyof Elements]: Infer<Elements[Index]>
			},
			{ min: typeof minimumLength }
		>,
		{ min: typeof minimumLength }
	>,
	{ min: typeof minimumLength }
>({
	label: 'Tuple',
	arguments: [Argument.list(Argument.schema(), { label: 'Element schemas' })],
	rules: { min: minimumLength },
	compile:
		<const Elements extends readonly Schema<unknown, unknown>[]>(
			elements: Elements,
		): Validator<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }> =>
		(value) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const values = value as readonly unknown[]
			if (values.length !== elements.length)
				return {
					valid: false,
					errors: [
						{
							path: [],
							messages: [
								`Must be a tuple of exactly ${elements.length} ${elements.length === 1 ? 'element' : 'elements'}`,
							],
						},
					],
				}

			const errors: ValidationError[] = []
			const descriptors = Object.getOwnPropertyDescriptors(value) as unknown as ArrayDescriptors
			const transformedItems = new Map<number, unknown>()
			for (const [index, element] of elements.entries()) {
				const item = arrayIndexValue(value, descriptors, index)
				const result = element.validate(item)
				if (!result.valid) {
					errors.push(...result.errors.map((error) => ({ ...error, path: [index, ...error.path] })))
					continue
				}
				transformedItems.set(index, result.value)
			}
			if (errors.length > 0) return { valid: false, errors }
			return {
				valid: true,
				value: arrayWithOutputs(value, descriptors, transformedItems) as {
					-readonly [Index in keyof Elements]: Infer<Elements[Index]>
				},
			}
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns dense new arrays and exactly validates the declared tuple length', () => {
		const element = Schema.from<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const tuple = Language.from({ types: { tuple: tupleType }, codecs: {} })
			.compile()
			.tuple([element] as const)
		expect(tuple.validate([2])).toEqual({ valid: false, errors: [{ path: [0], messages: ['Must be text'] }] })
		const input = ['ok']
		const result = tuple.validate(input)
		expect(result).toEqual({ valid: true, value: input })
		if (result.valid) expect(result.value).not.toBe(input)
		expect(tuple.validate(['ok', 'extra'])).toEqual({
			valid: false,
			errors: [{ path: [], messages: ['Must be a tuple of exactly 1 element'] }],
		})
	})

	it('returns new arrays for empty tuples', () => {
		const tuple = Language.from({ types: { tuple: tupleType }, codecs: {} })
			.compile()
			.tuple([] as const)
		const input: unknown[] = []
		const result = tuple.validate(input)

		expect(result).toEqual({ valid: true, value: [] })
		if (result.valid) expect(result.value).not.toBe(input)
	})

	it('validates tuple holes as undefined and returns dense new arrays', () => {
		const optional = Schema.from<string | undefined>('optional', (value) => ({
			valid: true,
			value: value === undefined ? 'default' : typeof value === 'string' ? value : 'other',
		}))
		const tuple = Language.from({ types: { tuple: tupleType }, codecs: {} })
			.compile()
			.tuple([optional] as const)
		const sparse: unknown[] = []
		sparse.length = 1

		const result = tuple.validate(sparse)
		expect(result).toEqual({ valid: true, value: ['default'] })
		if (result.valid) {
			expect(result.value).not.toBe(sparse)
			expect(Object.hasOwn(result.value, 0)).toBe(true)
		}
		expect(Object.hasOwn(sparse, 0)).toBe(false)

		const rejecting = Language.from({ types: { tuple: tupleType }, codecs: {} })
			.compile()
			.tuple([
				Schema.from<string>('required', (value) =>
					typeof value === 'string'
						? { valid: true, value }
						: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
				),
			] as const)
		expect(rejecting.validate(sparse)).toEqual({
			valid: false,
			errors: [{ path: [0], messages: ['Must be text'] }],
		})
	})
}
