import type { Schema as SchemaInstance, SchemaValue, TypeAuthoring, ValidatorFn } from '@gorchestra/schema'
import { Argument, Type } from '@gorchestra/schema'

import type { ChildSchema } from '../utils/composite.js'
import { childArgument, collectChildren } from '../utils/composite.js'

type ObjectValue<Fields extends Record<string, ChildSchema>> = {
	-readonly [Key in keyof Fields]: SchemaValue<Fields[Key]>
}
type ObjectCapability<Fields extends Record<string, ChildSchema>> = string extends keyof Fields
	? boolean
	: true extends { [Key in keyof Fields]: [Fields[Key]['async']] extends [true] ? true : false }[keyof Fields]
		? true
		: true extends { [Key in keyof Fields]: boolean extends Fields[Key]['async'] ? true : false }[keyof Fields]
			? boolean
			: false

export const objectType = Type.composite<
	<const Fields extends Record<string, ChildSchema>>(
		fields: Fields,
	) => ReturnType<
		TypeAuthoring<ObjectValue<Fields>, [fields: Fields], ObjectCapability<Fields>, Record<never, never>>
	>
>(
	{
		label: 'Object',
		async: false,
		rules: {},
		arguments: [Argument.record(childArgument, { label: 'Field schemas' })],
		compile:
			<const Fields extends Record<string, ChildSchema>>(
				fields: Fields,
			): ValidatorFn<ObjectValue<Fields>, false> =>
			(value, execution) => {
				if (value === null || typeof value !== 'object' || Array.isArray(value))
					return execution.invalid([{ path: [], messages: ['is not an object'] }])

				const record = value as Record<string, unknown>
				const descriptors = Object.getOwnPropertyDescriptors(record)
				Object.setPrototypeOf(descriptors, null)
				const schemas: Readonly<Record<string, ChildSchema>> = fields
				const entries = Object.entries(schemas)
				const children = entries.map(([key, child]) => {
					const descriptor = descriptors[key]
					const childValue: unknown =
						descriptor === undefined
							? undefined
							: 'value' in descriptor
								? descriptor.value
								: descriptor.get === undefined
									? undefined
									: Reflect.get(record, key)
					return { schema: child, value: childValue, path: [key] }
				})
				return collectChildren(
					execution,
					children,
					(outputs) =>
						Object.fromEntries(entries.map(([key], index) => [key, outputs[index]])) as ObjectValue<Fields>,
				)
			},
	},
	(fields: Readonly<Record<string, ChildSchema>>) => Object.values(fields).some((field) => field.async),
)

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { capabilityInputs, invalidResult, syncSchema } = await import('../schema.fixtures.test.js')

	const use = objectType.use('object')

	it('declares sync, async, and indeterminate child capabilities', () => {
		const { sync, deferred, uncertain } = capabilityInputs()
		const synchronous = use({ value: sync })
		const asynchronous = use({ value: deferred })
		const indeterminate = use({ value: uncertain })
		const mixed = use({ uncertain, deferred })
		const empty = use({})
		const children: Record<string, SchemaInstance<string, Record<never, never>, boolean>> = { value: uncertain }
		const open = use(children)

		expectTypeOf<typeof synchronous.async>().toEqualTypeOf<false>()
		expectTypeOf<typeof asynchronous.async>().toEqualTypeOf<true>()
		expectTypeOf<typeof indeterminate.async>().toEqualTypeOf<boolean>()
		expectTypeOf<typeof mixed.async>().toEqualTypeOf<true>()
		expectTypeOf<typeof empty.async>().toEqualTypeOf<false>()
		expectTypeOf<typeof open.async>().toEqualTypeOf<boolean>()
		expect([
			synchronous.async,
			asynchronous.async,
			indeterminate.async,
			mixed.async,
			empty.async,
			open.async,
		]).toEqual([false, true, true, true, false, true])
	})

	it('uses one descriptor snapshot and safely materializes an own __proto__ field', async () => {
		const original = { first: 'original', later: 'snapshot' }
		let laterDescriptorReads = 0
		const submitted = new Proxy(original, {
			getOwnPropertyDescriptor(target, key) {
				if (key === 'later') laterDescriptorReads += 1
				return Reflect.getOwnPropertyDescriptor(target, key)
			},
		})
		const first = syncSchema<string>('first', (value) => {
			original.later = 'mutated'
			return { valid: true, value: String(value) }
		})
		const later = syncSchema<string>('later', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value : 'invalid',
		}))
		const schema = use({ first, later })
		const result = schema.validate(submitted)
		expect(result).toEqual({ valid: true, value: { first: 'original', later: 'snapshot' } })
		expect(laterDescriptorReads).toBe(1)
		expect(original.later).toBe('mutated')

		const protoField = syncSchema<string>('protoField', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value.trim() : 'default',
		}))
		const protoFields: Record<string, SchemaInstance<string, Record<never, never>, false>> = Object.fromEntries([
			['__proto__', protoField],
		])
		const protoSchema = use(protoFields)
		const protoInput = Object.fromEntries([['__proto__', ' value ']])
		const protoResult = await protoSchema.validateAsync(protoInput)
		expect(protoResult).toEqual({ valid: true, value: Object.fromEntries([['__proto__', 'value']]) })
		if (protoResult.valid) {
			expect(Object.hasOwn(protoResult.value, '__proto__')).toBe(true)
			expect(Object.getPrototypeOf(protoResult.value)).toBe(Object.getPrototypeOf(protoInput))
		}
	})

	it('always returns new objects, including empty objects, and materializes missing fields', () => {
		const optional = syncSchema<string | undefined>('optional', (value) => ({
			valid: true,
			value: typeof value === 'string' || value === undefined ? value : undefined,
		}))
		const object = use({ optional })
		const empty = use({})
		const input = { extra: true }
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
		expect(nullPrototypeResult).toEqual({ valid: true, value: {} })
		if (nullPrototypeResult.valid) expect(Object.getPrototypeOf(nullPrototypeResult.value)).toBe(Object.prototype)
	})

	it('strips extras and returns a plain object while reading declared accessors once', () => {
		let reads = 0
		let extraReads = 0
		const metadata = Symbol('metadata')
		const prototype = { inherited: true }
		const input = Object.create(prototype) as { name: string; extra: string }
		Object.defineProperty(input, 'name', {
			get: () => ((reads += 1) === 1 ? 'value' : 'changed'),
			enumerable: false,
			configurable: true,
		})
		Object.defineProperty(input, 'extra', {
			value: 'hidden',
			writable: false,
			enumerable: false,
			configurable: false,
		})
		Object.defineProperty(input, 'visible', { value: 'extra', enumerable: true })
		Object.defineProperty(input, 'extraGetter', {
			get() {
				extraReads += 1
				return 'unused'
			},
			enumerable: true,
		})
		Object.defineProperty(input, metadata, { value: 'symbol', enumerable: false })
		Object.freeze(input)
		const name = syncSchema<string>('name', (value) => ({ valid: true, value: String(value) }))
		const object = use({ name })
		const result = object.validate(input)

		expect(result).toEqual({ valid: true, value: { name: 'value' } })
		expect(reads).toBe(1)
		expect(extraReads).toBe(0)
		if (!result.valid) throw new Error('Expected a successful object')
		expect(result.value).not.toBe(input)
		expect(Object.getPrototypeOf(result.value)).toBe(Object.prototype)
		expect(Reflect.ownKeys(result.value)).toEqual(['name'])
		expect(Object.getOwnPropertyDescriptor(result.value, 'name')).toEqual({
			value: 'value',
			writable: true,
			enumerable: true,
			configurable: true,
		})
		expect(Reflect.has(result.value, 'inherited')).toBe(false)
		expect(Object.isExtensible(result.value)).toBe(true)
		expect(Object.getOwnPropertyDescriptor(input, 'name')).toHaveProperty('get')
		expect(Object.hasOwn(input, 'extra')).toBe(true)
		expect(Object.isFrozen(input)).toBe(true)
	})

	it('preserves transformed and defaulted own __proto__ fields without changing the output prototype', async () => {
		const field = syncSchema<string>('field', (value) => ({
			valid: true,
			value: typeof value === 'string' ? value.trim() : 'default',
		}))
		const schema = use(Object.fromEntries([['__proto__', field]]))
		const supplied: Record<string, string> = Object.fromEntries([['__proto__', ' value ']])
		const expectedPrototype = Reflect.getPrototypeOf(supplied)
		for (const [input, expected] of [
			[supplied, 'value'],
			[{}, 'default'],
		]) {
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
		const name = syncSchema<string>('name', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: invalidResult([{ path: [], messages: ['Must be text'] }]),
		)
		const object = use({ name })
		expect(object.validate({ name: 2 })).toMatchObject({
			valid: false,
			error: { errors: [{ path: ['name'], messages: ['Must be text'] }] },
		})
	})

	it('preserves an empty-diagnostic child failure and still executes later children', () => {
		let calls = 0
		const first = syncSchema<string>('first', () => invalidResult([]))
		const later = syncSchema<string>('later', (value, ctx) => {
			calls += 1
			return ctx.valid(String(value))
		})
		const result = use({ first, later }).validate({ first: 'x', later: 'y' })

		expect(result).toMatchObject({ valid: false, error: { errors: [] } })
		expect(calls).toBe(1)
	})
}
