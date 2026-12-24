import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { Infer, ValidationError, Validator } from '@gorchestra/schema'

import { collectChildren, prefixError } from './shared.js'

export type ObjectValue<Fields extends Record<string, SchemaInstance<unknown, unknown, boolean>>> = {
	-readonly [Key in keyof Fields]: Infer<Fields[Key]>
}
export type ObjectCapability<Fields extends Record<string, SchemaInstance<unknown, unknown, boolean>>> =
	string extends keyof Fields ? boolean : true extends Fields[keyof Fields]['async'] ? true : false
export type ObjectAuthoring = <const Fields extends Record<string, SchemaInstance<unknown, unknown, boolean>>>(
	fields: Fields,
) => SchemaInstance<ObjectValue<Fields>, Record<never, never>, ObjectCapability<Fields>>

export const objectType: Type<ObjectAuthoring> = Type.from<ObjectAuthoring>({
	label: 'Object',
	arguments: [Argument.record(Argument.schema(), { label: 'Field schemas' })],
	compile:
		<const Fields extends Record<string, SchemaInstance<unknown, unknown, boolean>>>(
			fields: Fields,
		): Validator<ObjectValue<Fields>, false, ObjectCapability<Fields>> =>
		(value, execution) => {
			if (value === null || typeof value !== 'object' || Array.isArray(value))
				return { valid: false, errors: [{ path: [], messages: ['Must be an object'] }] }

			const record = value as Record<string, unknown>
			const children = Object.entries(fields).map(([key, child]) => ({
				schema: child as SchemaInstance<unknown, unknown, ObjectCapability<Fields>>,
				value: Object.hasOwn(record, key) ? record[key] : undefined,
				path: (error: ValidationError) => prefixError(key, error).path,
			}))
			return collectChildren(execution, children, record as ObjectValue<Fields>) as ReturnType<
				Validator<ObjectValue<Fields>, false, ObjectCapability<Fields>>
			>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates own object fields and retains nested paths', () => {
		const name = SchemaInstance.from<string>('name', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const object = Language.from({ object: objectType }).compile().object({ name })
		expect(object.validate({ name: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['name'], messages: ['Must be text'] }],
		})
	})
}
