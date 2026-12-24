import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { Infer, ValidationError, Validator } from '@gorchestra/schema'

export type ObjectValue<Fields extends Record<string, Schema<unknown, unknown>>> = {
	-readonly [Key in keyof Fields]: Infer<Fields[Key]>
}
export type ObjectAuthoring = <const Fields extends Record<string, Schema<unknown, unknown>>>(
	fields: Fields,
) => Schema<ObjectValue<Fields>>

export const objectType: Type<ObjectAuthoring> = Type.from<ObjectAuthoring>({
	label: 'Object',
	arguments: [Argument.record(Argument.schema(), { label: 'Field schemas' })],
	compile:
		<const Fields extends Record<string, Schema<unknown, unknown>>>(
			fields: Fields,
		): Validator<ObjectValue<Fields>> =>
		(value) => {
			if (value === null || typeof value !== 'object' || Array.isArray(value))
				return { valid: false, errors: [{ path: [], messages: ['Must be an object'] }] }

			const record = value as Record<string, unknown>
			const errors: ValidationError[] = []
			for (const [key, child] of Object.entries(fields)) {
				const result = Reflect.apply(child.validate, child, [
					Object.hasOwn(record, key) ? record[key] : undefined,
				])
				if (!result.valid)
					errors.push(...result.errors.map((error) => ({ ...error, path: [key, ...error.path] })))
			}
			return errors.length === 0
				? { valid: true, value: record as ObjectValue<Fields> }
				: { valid: false, errors }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates own object fields and retains nested paths', () => {
		const name = Schema.from<string>('name', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const object = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object({ name })
		expect(object.validate({ name: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['name'], messages: ['Must be text'] }],
		})
	})
}
