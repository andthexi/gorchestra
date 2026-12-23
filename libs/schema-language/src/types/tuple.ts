import { Argument, Schema, Type } from '@gorchestra/schema'
import type { AuthoredSchema, Infer, ValidationContext, ValidationResult } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'

export const tupleType: Type<
	unknown[],
	[ReturnType<typeof Argument.list>],
	{ min: typeof minimumLength },
	<const Elements extends readonly Schema<unknown, unknown>[]>(
		elements: Elements,
	) => AuthoredSchema<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }, { min: typeof minimumLength }>
> = Type.composite({
	label: 'Tuple',
	arguments: [Argument.list(Argument.schema(), { label: 'Element schemas' })],
	rules: { min: minimumLength },
	validate: (value: readonly unknown[]): ValidationResult => (Array.isArray(value) ? true : 'Must be an array'),
	factory:
		(create) =>
		<const Elements extends readonly Schema<unknown, unknown>[]>(elements: Elements) => {
			const validateTuple = function (this: void, context: ValidationContext): ValidationResult {
				const values = context.value as readonly unknown[]
				if (values.length !== elements.length)
					return `Must be a tuple of exactly ${elements.length} ${elements.length === 1 ? 'element' : 'elements'}`
				for (const [index, element] of elements.entries()) {
					const result = Reflect.apply(element.validate, element, [values[index]])
					if (!result.valid) context.collectErrors(result.errors, index)
				}
				return true
			}
			return create<{ -readonly [Index in keyof Elements]: Infer<Elements[Index]> }>(validateTuple)
		},
})

void minimumLength

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates tuple positions and exact heterogeneous length', () => {
		const tuple = tupleType.compile('tuple')([
			new Schema<string>(({ value }) => (typeof value === 'string' ? true : 'Must be text')),
		])
		expect(tuple.validate([2])).toEqual({ valid: false, errors: [{ path: [0], messages: ['Must be text'] }] })
		expect(tuple.validate(['ok', 'extra'])).toMatchObject({ valid: false })
	})
}
