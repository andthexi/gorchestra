import type { Schema as SchemaInstance, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

export const optionalType = Type.composite<
	<Value, Async extends boolean>(
		schema: SchemaInstance<Value, Record<never, never>, Async>,
	) => ReturnType<TypeAuthoring<Value | undefined, [schema: typeof schema], Async, Record<never, never>>>
>(
	{
		label: 'Optional',
		async: false,
		arguments: [Argument.schema<unknown, boolean>({ label: 'Schema' })],
		guarantee: Guarantee.none(),
		compile:
			<Value, Async extends boolean>(schema: SchemaInstance<Value, Record<never, never>, Async>) =>
			(value, ctx) =>
				value === undefined ? ctx.valid(value) : ctx.run(schema, value),
	},
	(schema) => schema.async,
)

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const { stringType } = await import('./string/index.js')
	const use = optionalType.use('optional')
	const string = stringType.use('string')()

	it('accepts undefined and values accepted by its child Schema', () => {
		const optional = use(string)
		expect(optional.validate(undefined)).toEqual({ valid: true, value: undefined })
		expect(optional.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
	})

	it('delegates other values to its child Schema', () => {
		expect(use(string).validate(null)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['is not a string'] }] },
		})
	})
}
