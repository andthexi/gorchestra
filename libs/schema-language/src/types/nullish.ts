import type { Schema as SchemaInstance, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

export const nullishType = Type.composite<
	<Value, Async extends boolean>(
		schema: SchemaInstance<Value, Record<never, never>, Async>,
	) => ReturnType<TypeAuthoring<Value | null | undefined, [schema: typeof schema], Async, Record<never, never>>>
>(
	{
		label: 'Nullish',
		async: false,
		arguments: [Argument.schema<unknown, boolean>({ label: 'Schema' })],
		guarantee: Guarantee.none(),
		compile:
			<Value, Async extends boolean>(schema: SchemaInstance<Value, Record<never, never>, Async>) =>
			(value, ctx) =>
				value === null || value === undefined ? ctx.valid(value) : ctx.run(schema, value),
	},
	(schema) => schema.async,
)

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const { stringType } = await import('./string/index.js')
	const use = nullishType.use('nullish')
	const string = stringType.use('string')()

	it('accepts null, undefined, and values accepted by its child Schema', () => {
		const nullish = use(string)
		expect(nullish.validate(null)).toEqual({ valid: true, value: null })
		expect(nullish.validate(undefined)).toEqual({ valid: true, value: undefined })
		expect(nullish.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	})

	it('delegates other values to its child Schema', () => {
		expect(use(string).validate(42)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['is not a string'] }] },
		})
	})
}
