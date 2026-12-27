import type { SchemaValue, TypeAuthoring, ValidatorFn } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

import type { ChildSchema } from '../utils/composite.js'
import { childArgument, collectChildren } from '../utils/composite.js'

type ObjectValue<Fields extends Record<string, ChildSchema>> = {
	-readonly [Key in keyof Fields]: SchemaValue<Fields[Key]>
}

export const objectType = Type.composite<
	<const Fields extends Record<string, ChildSchema>>(
		fields: Fields,
	) => ReturnType<
		TypeAuthoring<
			{ -readonly [Key in keyof Fields]: SchemaValue<Fields[Key]> },
			[fields: Fields],
			string extends keyof Fields
				? boolean
				: true extends {
							[Key in keyof Fields]: [Fields[Key]['async']] extends [true] ? true : false
					  }[keyof Fields]
					? true
					: true extends {
								[Key in keyof Fields]: boolean extends Fields[Key]['async'] ? true : false
						  }[keyof Fields]
						? boolean
						: false,
			Record<never, never>
		>
	>
>(
	{
		label: 'Object',
		async: false,
		arguments: [Argument.record(childArgument, { label: 'Field schemas' })],
		guarantee: Guarantee.none(),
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
	const { expect, it } = import.meta.vitest
	const { stringType } = await import('./string/index.js')
	const { numberType } = await import('./number/index.js')
	const use = objectType.use('object')
	const string = stringType.use('string')
	const number = numberType.use('number')

	it('validates declared fields and returns a new object without extras', () => {
		const object = use({ name: string(), age: number() })
		const input = { name: 'Ada', age: 37, extra: 'discarded' }
		const result = object.validate(input)
		expect(result).toEqual({ valid: true, value: { name: 'Ada', age: 37 } })
		if (result.valid) expect(result.value).not.toBe(input)
		expect(use({}).validate({ extra: true })).toEqual({ valid: true, value: {} })
	})

	it('rejects non-objects, including arrays and null', () => {
		const object = use({ name: string() })
		for (const value of [undefined, null, 1, true, 'Ada', []])
			expect(object.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not an object'] }] },
			})
	})

	it('rejects missing fields and values that do not match their Types', () => {
		const object = use({ name: string(), age: number() })
		expect(object.validate({ age: 37 })).toMatchObject({
			valid: false,
			error: { errors: [{ path: ['name'], messages: ['is not a string'] }] },
		})
		expect(object.validate({ name: 'Ada', age: '37' })).toMatchObject({
			valid: false,
			error: { errors: [{ path: ['age'], messages: ['is not a number'] }] },
		})
	})
}
