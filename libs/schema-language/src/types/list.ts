import { Argument, Schema, Type } from '@gorchestra/schema'
import type { AuthoredSchema, ValidationContext, ValidationResult } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'

export const listType: Type<
	unknown[],
	[ReturnType<typeof Argument.schema>],
	{ min: typeof minimumLength },
	<Value>(element: Schema<Value>) => AuthoredSchema<Value[], { min: typeof minimumLength }>
> = Type.composite({
	label: 'List',
	arguments: [Argument.schema({ label: 'Element schema' })],
	rules: { min: minimumLength },
	validate: (value: readonly unknown[]): ValidationResult => (Array.isArray(value) ? true : 'Must be an array'),
	factory:
		(create) =>
		<Element>(element: Schema<Element>) => {
			const listValidation = (context: ValidationContext): ValidationResult => {
				for (const [index, item] of (context.value as readonly unknown[]).entries()) {
					const result = Reflect.apply(element.validate, element, [item])
					if (!result.valid) context.collectErrors(result.errors, index)
				}
				return true
			}
			return create<Element[]>(listValidation)
		},
})

void minimumLength

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates each item and retains its indexed error path', () => {
		const list = listType.compile('list')(
			new Schema<string>(({ value }) => (typeof value === 'string' ? true : 'Must be text')),
		)
		expect(list.validate(['ok', 2])).toEqual({
			valid: false,
			errors: [{ path: [1], messages: ['Must be text'] }],
		})
	})
}
