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
		const schema = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object({ first, later })
		const result = schema.validate(submitted)
		expect(result).toEqual({ valid: true, value: { first: 'original', later: 'snapshot' } })
		expect(laterDescriptorReads).toBe(1)
		expect(original.later).toBe('mutated')

		const protoField = SchemaInstance.from<string>('protoField', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value.trim() : 'default',
		}))
		const protoFields: Record<string, SchemaInstance<string>> = Object.fromEntries([['__proto__', protoField]])
		const protoSchema = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object(protoFields)
		const protoInput = Object.fromEntries([['__proto__', ' value ']])
		const protoResult = await protoSchema.validateAsync(protoInput)
		expect(protoResult).toEqual({ valid: true, value: Object.fromEntries([['__proto__', 'value']]) })
		if (protoResult.valid) {
			expect(Object.hasOwn(protoResult.value, '__proto__')).toBe(true)
			expect(Object.getPrototypeOf(protoResult.value)).toBe(Object.getPrototypeOf(protoInput))
		}
	})

	it('always returns new objects, including empty objects, and materializes missing fields', () => {
		const optional = SchemaInstance.from<string | undefined>('optional', (value) => ({
			valid: true,
			value: typeof value === 'string' || value === undefined ? value : undefined,
		}))
		const object = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object({ optional })
		const empty = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object({})
		const input = {}
		const result = object.validate(input)
		const emptyResult = empty.validate(input)
		const nullPrototypeInput = Object.create(null) as object
		const nullPrototypeResult = empty.validate(nullPrototypeInput)

		expect(result).toEqual({ valid: true, value: { optional: undefined } })
		expect(emptyResult).toEqual({ valid: true, value: {} })
		if (result.valid && emptyResult.valid) {
			expect(result.value).not.toBe(input)
			expect(emptyResult.value).not.toBe(input)
			expect(Object.hasOwn(result.value, 'optional')).toBe(true)
			expect(Object.getPrototypeOf(result.value)).toBe(Object.getPrototypeOf(input))
		}
		if (nullPrototypeResult.valid) expect(Object.getPrototypeOf(nullPrototypeResult.value)).toBeNull()
	})

	it('preserves extra descriptors and prototype while reading and materializing declared accessors once', () => {
		let reads = 0
		const metadata = Symbol('metadata')
		const prototype = { inherited: true }
		const input = Object.create(prototype) as { name: string; extra: string }
		Object.defineProperty(input, 'name', {
			get: () => ((reads += 1) === 1 ? 'value' : 'changed'),
			enumerable: true,
			configurable: true,
		})
		Object.defineProperty(input, 'extra', {
			value: 'hidden',
			writable: false,
			enumerable: false,
			configurable: false,
		})
		Object.defineProperty(input, metadata, { value: 'symbol', enumerable: false })
		const name = SchemaInstance.from<string>('name', (value) => ({ valid: true, value: String(value) }))
		const object = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object({ name })
		const result = object.validate(input)

		expect(result).toMatchObject({ valid: true })
		expect(reads).toBe(1)
		if (!result.valid) throw new Error('Expected a successful object')
		expect(result.value).not.toBe(input)
		expect(Object.getPrototypeOf(result.value)).toBe(prototype)
		expect(Object.getOwnPropertyDescriptor(result.value, 'name')).toMatchObject({
			value: 'value',
			enumerable: true,
		})
		expect(Object.getOwnPropertyDescriptor(result.value, 'extra')).toEqual({
			value: 'hidden',
			writable: false,
			enumerable: false,
			configurable: false,
		})
		expect(Reflect.get(result.value, metadata)).toBe('symbol')
		expect(Object.getOwnPropertyDescriptor(input, 'name')).toHaveProperty('get')
	})

	it('preserves transformed and defaulted own __proto__ fields without changing the output prototype', async () => {
		const field = SchemaInstance.from<string>('field', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value.trim() : 'default',
		}))
		const schema = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object(Object.fromEntries([['__proto__', field]]))
		const supplied: Record<string, string> = Object.fromEntries([['__proto__', ' value ']])
		const expectedPrototype = Reflect.getPrototypeOf(supplied)
		for (const [input, expected] of [
			[supplied, 'value'],
			[{}, 'default'],
		] as const) {
			const result = await schema.validateAsync(input)
			expect(result.valid).toBe(true)
			if (!result.valid) throw new Error('Expected a successful transformed object')
			expect(Object.hasOwn(result.value, '__proto__')).toBe(true)
			expect(Reflect.get(result.value, '__proto__')).toBe(expected)
			expect(Object.getPrototypeOf(result.value)).toBe(expectedPrototype)
		}
		expect(Reflect.get(supplied, '__proto__')).toBe(' value ')
	})

	it('validates own object fields and retains nested paths', () => {
		const name = SchemaInstance.from<string>('name', (value) =>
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
