import type { Schema as SchemaInstance, TypeAuthoring } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

import type { LiteralValue } from './__arguments.js'

export const defaultType = Type.composite<
	<Value, Async extends boolean, Default extends LiteralValue>(
		schema: SchemaInstance<Value, Record<never, never>, Async>,
		defaultValue: Default,
	) => ReturnType<TypeAuthoring<Value, [schema: typeof schema, defaultValue: Default], Async, Record<never, never>>>
>(
	{
		label: 'Default',
		async: false,
		guarantee: Guarantee.none(),
		arguments: [
			Argument.schema<unknown, boolean>({ label: 'Schema' }),
			Argument.literal({ label: 'Default value' }),
		],
		compile:
			<Value, Async extends boolean>(
				schema: SchemaInstance<Value, Record<never, never>, Async>,
				defaultValue: LiteralValue,
			) =>
			(value, ctx) =>
				ctx.run(schema, value === undefined ? defaultValue : value),
	},
	(schema) => schema.async,
)

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const { nullableType } = await import('./nullable.js')
	const { stringType } = await import('./string/index.js')
	const use = defaultType.use('default')
	const string = stringType.use('string')()

	it('passes defined inputs or the default through the child Schema', () => {
		const defaulted = use(string, 'Ada')
		expect(defaulted.validate('Grace')).toEqual({ valid: true, value: 'Grace' })
		expect(defaulted.validate(undefined)).toEqual({ valid: true, value: 'Ada' })
	})

	it('validates the default and does not substitute for non-undefined inputs', () => {
		expect(use(string, 42).validate(undefined)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['is not a string'] }] },
		})
		expect(use(string, 'Ada').validate(null)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['is not a string'] }] },
		})
	})

	it('supports null defaults when the child Schema accepts null', () => {
		const nullable = nullableType.use('nullable')(string)
		expect(use(nullable, null).validate(undefined)).toEqual({ valid: true, value: null })
	})
}
