import { Argument, Schema, Type } from '@gorchestra/schema'
import type { AuthoredSchema, Infer, ValidationContext, ValidationResult } from '@gorchestra/schema'

export const objectType: Type<
	Record<string, unknown>,
	[ReturnType<typeof Argument.record>],
	Record<never, never>,
	<const Fields extends Record<string, Schema<unknown, unknown>>>(
		fields: Fields,
	) => AuthoredSchema<{ -readonly [Key in keyof Fields]: Infer<Fields[Key]> }, Record<never, never>>
> = Type.composite({
	label: 'Object',
	arguments: [Argument.record(Argument.schema(), { label: 'Field schemas' })],
	validate: (value: Record<string, unknown>): ValidationResult =>
		value !== null && typeof value === 'object' && !Array.isArray(value) ? true : 'Must be an object',
	factory:
		(create) =>
		<const Fields extends Record<string, Schema<unknown, unknown>>>(fields: Fields) => {
			const validateObject = function (this: void, context: ValidationContext): ValidationResult {
				const record = context.value as Record<string, unknown>
				for (const [key, child] of Object.entries(fields)) {
					const result = Reflect.apply(child.validate, child, [
						Object.hasOwn(record, key) ? record[key] : undefined,
					])
					if (!result.valid) context.collectErrors(result.errors, key)
				}
				return true
			}
			return create<{ -readonly [Key in keyof Fields]: Infer<Fields[Key]> }>(validateObject)
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates own object fields and retains nested paths', () => {
		const object = objectType.compile('object')({
			name: new Schema<string>(({ value }) => (typeof value === 'string' ? true : 'Must be text')),
		})
		expect(object.validate({ name: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['name'], messages: ['Must be text'] }],
		})
	})
}
