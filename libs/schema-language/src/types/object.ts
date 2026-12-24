import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { Infer, ValidationError, Validator } from '@gorchestra/schema'

export type ObjectValue<Fields extends Record<string, Schema<unknown, unknown>>> = {
	-readonly [Key in keyof Fields]: Infer<Fields[Key]>
}
export type ObjectAuthoring = <const Fields extends Record<string, Schema<unknown, unknown>>>(
	fields: Fields,
) => Schema<ObjectValue<Fields>>

function validateObjectFields(
	record: Record<string, unknown>,
	fields: Record<string, Schema<unknown, unknown>>,
): {
	errors: ValidationError[]
	transformedFields: Map<string, unknown>
	validatedFields: Map<string, { present: boolean; value: unknown }>
} {
	const errors: ValidationError[] = []
	const transformedFields = new Map<string, unknown>()
	const validatedFields = new Map<string, { present: boolean; value: unknown }>()
	for (const [key, child] of Object.entries(fields)) {
		const hasField = Object.hasOwn(record, key)
		const fieldValue = hasField ? record[key] : undefined
		const result = Reflect.apply(child.validate, child, [fieldValue])
		if (!result.valid) {
			errors.push(...result.errors.map((error) => ({ ...error, path: [key, ...error.path] })))
			continue
		}
		validatedFields.set(key, { present: hasField, value: result.value })
		if ((!hasField && result.value !== undefined) || (hasField && !Object.is(result.value, fieldValue)))
			transformedFields.set(key, result.value)
	}
	return { errors, transformedFields, validatedFields }
}

function objectWithTransformedFields(
	record: Record<string, unknown>,
	transformedFields: ReadonlyMap<string, unknown>,
	validatedFields: ReadonlyMap<string, { present: boolean; value: unknown }>,
): Record<string, unknown> {
	const descriptors = Object.getOwnPropertyDescriptors(record)
	Object.setPrototypeOf(descriptors, null)
	for (const [key, checked] of validatedFields) {
		if (!checked.present || transformedFields.has(key)) continue
		const descriptor = descriptors[key]
		if (descriptor === undefined || 'value' in descriptor) continue
		descriptors[key] = {
			value: checked.value,
			writable: true,
			enumerable: descriptor.enumerable ?? false,
			configurable: true,
		}
	}
	for (const [key, transformedValue] of transformedFields) {
		const descriptor = descriptors[key]
		descriptors[key] = {
			value: transformedValue,
			writable: descriptor !== undefined && 'writable' in descriptor ? descriptor.writable : true,
			enumerable: descriptor?.enumerable ?? true,
			configurable: descriptor?.configurable ?? true,
		}
	}
	const prototype = Reflect.getPrototypeOf(record)
	const output = Object.create(prototype) as Record<string, unknown>
	Object.defineProperties(output, descriptors)
	return output
}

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
			const { errors, transformedFields, validatedFields } = validateObjectFields(record, fields)
			if (errors.length > 0) return { valid: false, errors }
			if (transformedFields.size === 0) return { valid: true, value: record as ObjectValue<Fields> }
			return {
				valid: true,
				value: objectWithTransformedFields(record, transformedFields, validatedFields) as ObjectValue<Fields>,
			}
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
		const object = Language.from({ object: objectType }).compile().object({ name })
		expect(object.validate({ name: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['name'], messages: ['Must be text'] }],
		})
	})
}
