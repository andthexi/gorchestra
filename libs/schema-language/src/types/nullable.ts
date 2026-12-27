import type { Schema as SchemaInstance, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

export const nullableType = Type.composite<
	<Value, Async extends boolean>(
		schema: SchemaInstance<Value, Record<never, never>, Async>,
	) => ReturnType<TypeAuthoring<Value | null, [schema: typeof schema], Async, Record<never, never>>>
>(
	{
		label: 'Nullable',
		async: false,
		arguments: [Argument.schema<unknown, boolean>({ label: 'Schema' })],
		guarantee: Guarantee.none(),
		compile:
			<Value, Async extends boolean>(schema: SchemaInstance<Value, Record<never, never>, Async>) =>
			(value, ctx) =>
				value === null ? ctx.valid(value) : ctx.run(schema, value),
	},
	(schema) => schema.async,
)

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const { stringType } = await import('./string/index.js')
	const use = nullableType.use('nullable')
	const string = stringType.use('string')()

	it('accepts null and values accepted by its child Schema', () => {
		const nullable = use(string)
		expect(nullable.validate(null)).toEqual({ valid: true, value: null })
		expect(nullable.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	})

	it('delegates other values to its child Schema', () => {
		expect(use(string).validate(undefined)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['is not a string'] }] },
		})
	})
}
