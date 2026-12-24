import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { Infer, ValidationError, Validator } from '@gorchestra/schema'

import { collectChildren, prefixError } from './shared.js'

type ObjectValue<Fields extends Record<string, SchemaInstance<unknown, unknown, boolean>>> = {
	-readonly [Key in keyof Fields]: Infer<Fields[Key]>
}
type ObjectCapability<Fields extends Record<string, SchemaInstance<unknown, unknown, boolean>>> =
	string extends keyof Fields ? boolean : true extends Fields[keyof Fields]['async'] ? true : false
export const objectType = Type.from<
	<const Fields extends Record<string, SchemaInstance<unknown, unknown, boolean>>>(
		fields: Fields,
	) => SchemaInstance<
		{ -readonly [Key in keyof Fields]: Infer<Fields[Key]> },
		Record<never, never>,
		string extends keyof Fields ? boolean : true extends Fields[keyof Fields]['async'] ? true : false
	>
>({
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
			const descriptors = Object.getOwnPropertyDescriptors(record)
			Object.setPrototypeOf(descriptors, null)
			const fieldsWithValues = Object.entries(fields).map(([key, child]) => {
				const descriptor = descriptors[key]
				const childValue: unknown =
					descriptor === undefined
						? undefined
						: 'value' in descriptor
							? descriptor.value
							: descriptor.get === undefined
								? undefined
								: Reflect.get(record, key)
				return { key, child, descriptor, childValue }
			})
			const children = fieldsWithValues.map(({ key, child, childValue }) => ({
				schema: child as SchemaInstance<unknown, unknown, ObjectCapability<Fields>>,
				value: childValue,
				path: (error: ValidationError) => prefixError(key, error).path,
			}))
			return collectChildren(execution, children, (outputs) => {
				for (const [index, { key, descriptor }] of fieldsWithValues.entries()) {
					Object.defineProperty(descriptors, key, {
						value: {
							value: outputs[index],
							writable: descriptor === undefined || !('writable' in descriptor) || descriptor.writable,
							enumerable: descriptor?.enumerable ?? true,
							configurable: descriptor?.configurable ?? true,
						},
						writable: true,
						enumerable: true,
						configurable: true,
					})
				}
				const output = Object.create(Reflect.getPrototypeOf(record)) as ObjectValue<Fields>
				Object.defineProperties(output, descriptors)
				return output
			}) as ReturnType<Validator<ObjectValue<Fields>, false, ObjectCapability<Fields>>>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('uses one descriptor snapshot and safely materializes an own __proto__ field', async () => {
		const original = { first: 'original', later: 'snapshot' }
		let laterDescriptorReads = 0
		const submitted = new Proxy(original, {
			getOwnPropertyDescriptor(target, key) {
				if (key === 'later') laterDescriptorReads += 1
				return Reflect.getOwnPropertyDescriptor(target, key)
			},
		})
		const first = SchemaInstance.from<string>('first', (value) => {
			original.later = 'mutated'
			return { valid: true, value: String(value) }
		})
		const later = SchemaInstance.from<string>('later', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value : 'invalid',
		}))
		const schema = Language.from({ object: objectType }).compile().object({ first, later })
		const result = schema.validate(submitted)
		expect(result).toEqual({ valid: true, value: { first: 'original', later: 'snapshot' } })
		expect(laterDescriptorReads).toBe(1)
		expect(original.later).toBe('mutated')

		const protoField = SchemaInstance.from<string>('protoField', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value.trim() : 'default',
		}))
		const protoFields: Record<string, SchemaInstance<string>> = Object.fromEntries([['__proto__', protoField]])
		const protoSchema = Language.from({ object: objectType }).compile().object(protoFields)
		const protoInput = Object.fromEntries([['__proto__', ' value ']])
		const protoResult = await protoSchema.validateAsync(protoInput)
		expect(protoResult).toEqual({ valid: true, value: Object.fromEntries([['__proto__', 'value']]) })
		if (protoResult.valid) {
			expect(Object.hasOwn(protoResult.value, '__proto__')).toBe(true)
			expect(Object.getPrototypeOf(protoResult.value)).toBe(Object.getPrototypeOf(protoInput))
		}
	})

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
