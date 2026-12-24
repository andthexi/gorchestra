import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { Infer, ValidationError, Validator } from '@gorchestra/schema'

type ObjectValue<Fields extends Record<string, Schema<unknown, unknown>>> = {
	-readonly [Key in keyof Fields]: Infer<Fields[Key]>
}
function objectWithOutputs(
	record: Record<string, unknown>,
	descriptors: ReturnType<typeof Object.getOwnPropertyDescriptors>,
	validatedFields: ReadonlyMap<string, unknown>,
): Record<string, unknown> {
	for (const [key, checkedValue] of validatedFields) {
		const descriptor = descriptors[key]
		Object.defineProperty(descriptors, key, {
			value: {
				value: checkedValue,
				writable: descriptor === undefined || !('writable' in descriptor) || descriptor.writable,
				enumerable: descriptor?.enumerable ?? true,
				configurable: descriptor?.configurable ?? true,
			},
			writable: true,
			enumerable: true,
			configurable: true,
		})
	}
	const output = Object.create(Reflect.getPrototypeOf(record)) as Record<string, unknown>
	Object.defineProperties(output, descriptors)
	return output
}

export const objectType = Type.from<
	<const Fields extends Record<string, Schema<unknown, unknown>>>(
		fields: Fields,
	) => Schema<{ -readonly [Key in keyof Fields]: Infer<Fields[Key]> }>
>({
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
			const descriptors = Object.getOwnPropertyDescriptors(record)
			Object.setPrototypeOf(descriptors, null)
			const errors: ValidationError[] = []
			const validatedFields = new Map<string, unknown>()
			for (const [key, child] of Object.entries(fields)) {
				const descriptor = descriptors[key]
				const fieldValue: unknown =
					descriptor?.get === undefined
						? descriptor !== undefined && 'value' in descriptor
							? descriptor.value
							: undefined
						: Reflect.get(record, key)
				const result = child.validate(fieldValue)
				if (!result.valid) {
					errors.push(...result.errors.map((error) => ({ ...error, path: [key, ...error.path] })))
					continue
				}
				validatedFields.set(key, result.value)
			}
			if (errors.length > 0) return { valid: false, errors }

			return {
				valid: true,
				value: objectWithOutputs(record, descriptors, validatedFields) as ObjectValue<Fields>,
			}
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns a new object for unchanged child values and preserves own-field validation', () => {
		const name = Schema.from<string>('name', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const object = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object({ name })
		const input = { name: 'Ada' }
		const result = object.validate(input)
		expect(result).toEqual({ valid: true, value: input })
		if (result.valid) {
			expect(result.value).not.toBe(input)
			expect(Object.getPrototypeOf(result.value)).toBe(Object.getPrototypeOf(input))
		}
		expect(object.validate({ name: 2 })).toEqual({
			valid: false,
			errors: [{ path: ['name'], messages: ['Must be text'] }],
		})
	})

	it('validates declared fields from one descriptor snapshot before child validators can mutate input', () => {
		const input = { first: 'original', later: 'snapshot' }
		let laterDescriptorReads = 0
		const submitted = new Proxy(input, {
			getOwnPropertyDescriptor(target, key) {
				if (key === 'later') laterDescriptorReads += 1
				return Reflect.getOwnPropertyDescriptor(target, key)
			},
		})
		const first = Schema.from<string>('first', (value) => {
			input.later = 'mutated'
			return { valid: true, value: typeof value === 'string' ? value : 'invalid' }
		})
		const later = Schema.from<string>('later', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value : 'invalid',
		}))
		const object = Language.from({ types: { object: objectType }, codecs: {} })
			.compile()
			.object({ first, later })
		const result = object.validate(submitted)

		expect(result).toEqual({ valid: true, value: { first: 'original', later: 'snapshot' } })
		expect(laterDescriptorReads).toBe(1)
		expect(input.later).toBe('mutated')
	})

	it('always returns new objects, including empty objects, and materializes missing fields', () => {
		const optional = Schema.from<string | undefined>('optional', (value) => ({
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
		const name = Schema.from<string>('name', (value) => ({ valid: true, value: String(value) }))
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

	it('preserves transformed and defaulted own __proto__ fields without changing the output prototype', () => {
		const field = Schema.from<string>('field', (value) => ({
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
			const result = schema.validate(input)
			expect(result.valid).toBe(true)
			if (!result.valid) throw new Error('Expected a successful transformed object')
			expect(Object.hasOwn(result.value, '__proto__')).toBe(true)
			expect(Reflect.get(result.value, '__proto__')).toBe(expected)
			expect(Object.getPrototypeOf(result.value)).toBe(expectedPrototype)
		}
		expect(Reflect.get(supplied, '__proto__')).toBe(' value ')
	})
}
