import type { Schema as SchemaInstance, SchemaValue, TypeAuthoring, ValidationPathError } from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

import { collectChildren } from '../../utils/composite.js'
import { nonEmptyRule } from './rules/non-empty.js'

const rules = { nonEmpty: nonEmptyRule }

export const recordType = Type.composite<
	<Key extends string, Value, KeyAsync extends boolean, ValueAsync extends boolean>(
		keySchema: SchemaInstance<Key, Record<never, never>, KeyAsync>,
		valueSchema: SchemaInstance<Value, Record<never, never>, ValueAsync>,
	) => ReturnType<
		TypeAuthoring<
			Record<string, Value>,
			[keySchema: typeof keySchema, valueSchema: typeof valueSchema],
			KeyAsync | ValueAsync,
			typeof rules
		>
	>
>(
	{
		label: 'Record',
		async: false,
		arguments: [
			Argument.schema<string, boolean>({ label: 'Key schema' }),
			Argument.schema<unknown, boolean>({ label: 'Value schema' }),
		],
		guarantee: Guarantee.none(),
		rules,
		compile:
			<Key extends string, Value, KeyAsync extends boolean, ValueAsync extends boolean>(
				keySchema: SchemaInstance<Key, Record<never, never>, KeyAsync>,
				valueSchema: SchemaInstance<Value, Record<never, never>, ValueAsync>,
			) =>
			(value, execution) => {
				if (value === null || typeof value !== 'object' || Array.isArray(value))
					return execution.invalid([{ path: [], messages: ['is not a record'] }])

				const entries = Object.entries(value as Record<string, unknown>)
				const children = entries.flatMap(([key, childValue]) => [
					{ schema: keySchema, value: key, path: [key] },
					{ schema: valueSchema, value: childValue, path: [key] },
				])
				const childResult = collectChildren(execution, children, (outputs) => outputs)
				return execution.map(childResult, (result) => {
					switch (result.valid) {
						case false:
							return result
						case true: {
							const keys = new Set<string>()
							const outputEntries: [string, Value][] = []
							const errors: ValidationPathError[] = []
							for (const [index, [key]] of entries.entries()) {
								const outputKey = result.value[index * 2]
								if (typeof outputKey !== 'string') {
									errors.push({ path: [key], messages: ['is not a string'] })
									continue
								}
								if (keys.has(outputKey)) {
									errors.push({
										path: [key],
										messages: ['collides with another record key'],
									})
									continue
								}
								keys.add(outputKey)
								outputEntries.push([outputKey, result.value[index * 2 + 1] as Value])
							}
							return errors.length === 0
								? execution.valid(Object.fromEntries(outputEntries))
								: execution.invalid(errors)
						}
						default:
							throw new Error('Invalid record child result')
					}
				})
			},
	},
	(keySchema, valueSchema) => keySchema.async || valueSchema.async,
)

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { stringType } = await import('../string/index.js')
	const { numberType } = await import('../number/index.js')
	const use = recordType.use('record')
	const string = stringType.use('string')()
	const number = numberType.use('number')()

	it('validates each own string key and value into a fresh record', () => {
		const input = { age: 37, score: 98 }
		const result = use(string, number).validate(input)
		expect(result).toEqual({ valid: true, value: { age: 37, score: 98 } })
		if (result.valid) expect(result.value).not.toBe(input)
		expect(use(string, number).validate({})).toEqual({ valid: true, value: {} })
	})

	it('reports invalid keys and values at their source key paths', () => {
		const key = string.min(2)
		expect(use(key, number).validate({ x: 'not a number' })).toMatchObject({
			valid: false,
			error: {
				errors: [
					{
						path: ['x'],
						messages: ['must contain 2 or more characters', 'is not a number'],
					},
				],
			},
		})
	})

	it('uses transformed key outputs and rejects key collisions', () => {
		const lowerCaseType = Type.from<TypeAuthoring<string, [], false, Record<never, never>>>({
			guarantee: Guarantee.none(),
			label: 'Lowercase key',
			arguments: [],
			async: false,
			compile: () => (value, ctx) =>
				typeof value === 'string'
					? ctx.valid(value.toLowerCase())
					: ctx.invalid([{ path: [], messages: ['is not a string'] }]),
		})
		const lowerCase = lowerCaseType.use('lowercase')()
		expect(use(lowerCase, number).validate({ Name: 1, Age: 2 })).toEqual({
			valid: true,
			value: { name: 1, age: 2 },
		})
		expect(use(lowerCase, number).validate({ Name: 1, name: 2 })).toMatchObject({
			valid: false,
			error: {
				errors: [{ path: ['name'], messages: ['collides with another record key'] }],
			},
		})
	})

	it('exposes nonEmpty while retaining the record value type', () => {
		const schema = use(string, number).nonEmpty()
		expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<Record<string, number>>()
		expect(schema.validate({ age: 37 })).toEqual({ valid: true, value: { age: 37 } })
		expect(schema.validate({})).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['must not be empty'] }] },
		})
	})

	it('rejects non-record inputs', () => {
		for (const value of [undefined, null, 1, true, 'value', []])
			expect(use(string, number).validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not a record'] }] },
			})
	})
}
