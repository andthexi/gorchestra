import { Argument, Schema, Type } from '@gorchestra/schema'
import type { AuthoredSchema, ValidationContext, ValidationResult } from '@gorchestra/schema'

export const boxType: Type<
	{ value: unknown },
	[ReturnType<typeof Argument.schema>],
	Record<never, never>,
	<Value>(child: Schema<Value>) => AuthoredSchema<{ value: Value }, Record<never, never>>
> = Type.composite({
	label: 'Box',
	arguments: [Argument.schema({ label: 'Value schema' })],
	validate: (value: { value: unknown }): ValidationResult =>
		value !== null && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'value')
			? true
			: 'Must be a box',
	factory:
		(create) =>
		<Value>(child: Schema<Value>) => {
			const validateBox = function (this: void, context: ValidationContext): ValidationResult {
				const result = Reflect.apply(child.validate, child, [(context.value as { value: unknown }).value])
				if (!result.valid) context.collectErrors(result.errors, 'value')
				return true
			}
			return create<{ value: Value }>(validateBox)
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates a boxed value and prefixes child errors', () => {
		const box = boxType.compile('box')(
			new Schema<string>(({ value }) => (typeof value === 'string' ? true : 'Must be text')),
		)
		expect(box.validate({ value: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['value'], messages: ['Must be text'] }],
		})
		expect(box.validate({})).toMatchObject({ valid: false })
	})
}
