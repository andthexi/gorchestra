import type {
	Runnable,
	SchemaValue,
	TypeAuthoring,
	ValidationPathError,
	ValidationResult,
	ValidatorFn,
} from '@gorchestra/schema'
import { Argument, Guarantee, Type } from '@gorchestra/schema'

import type { ChildSchema } from '../utils/composite.js'
import { childArgument } from '../utils/composite.js'

type OrValue<Schemas extends readonly ChildSchema[]> = SchemaValue<Schemas[number]>

export const orType = Type.composite<
	<const Schemas extends readonly ChildSchema[]>(
		schemas: Schemas,
	) => ReturnType<
		TypeAuthoring<
			SchemaValue<Schemas[number]>,
			[schemas: Schemas],
			number extends Schemas['length']
				? boolean
				: true extends {
							[Index in keyof Schemas]: [Schemas[Index]['async']] extends [true] ? true : false
					  }[number]
					? true
					: true extends {
								[Index in keyof Schemas]: boolean extends Schemas[Index]['async'] ? true : false
						  }[number]
						? boolean
						: false,
			Record<never, never>
		>
	>
>(
	{
		label: 'Or',
		async: false,
		arguments: [Argument.list(childArgument, { label: 'Alternative schemas' })],
		guarantee: Guarantee.none(),
		compile:
			<const Schemas extends readonly ChildSchema[]>(schemas: Schemas): ValidatorFn<OrValue<Schemas>, false> =>
			(value, execution) => {
				const errors: ValidationPathError[] = []
				let success: Extract<ValidationResult<OrValue<Schemas>>, { valid: true }> | undefined
				let progress = execution.map<void, void>(undefined, () => undefined)
				for (const [index, schema] of schemas.entries()) {
					progress = execution.map<void, void>(progress, () => {
						if (success !== undefined) return
						return execution.map<ValidationResult<OrValue<Schemas>>, void>(
							execution.run(schema as Runnable<OrValue<Schemas>, boolean>, value),
							(result) => {
								switch (result.valid) {
									case true:
										success = result
										break
									case false:
										if (result.error.errors.length === 0)
											errors.push({
												path: ['$or', index],
												messages: ['does not match this schema'],
											})
										for (const error of result.error.errors)
											errors.push({
												path: ['$or', index, ...error.path],
												messages: error.messages,
											})
										break
									default:
										throw new Error('Invalid Or child validator result')
								}
							},
						)
					})
				}
				return execution.map<void, ValidationResult<OrValue<Schemas>>>(
					progress,
					() =>
						success ??
						execution.invalid(
							errors.length === 0 ? [{ path: [], messages: ['does not match any schema'] }] : errors,
						),
				)
			},
	},
	(schemas: readonly ChildSchema[]) => schemas.some((schema) => schema.async),
)

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { stringType } = await import('./string/index.js')
	const { numberType } = await import('./number/index.js')
	const { objectType } = await import('./object.js')
	const { listType } = await import('./list.js')
	const { defaultType } = await import('./default.js')
	const { optionalType } = await import('./optional.js')
	const use = orType.use('or')
	const string = stringType.use('string')()
	const number = numberType.use('number')()
	const object = objectType.use('object')
	const list = listType.use('list')

	it('accepts the first matching alternative and infers the output union', () => {
		const or = use([string, number])
		expectTypeOf(or.assert('Ada')).toEqualTypeOf<string | number>()
		expect(or.validate('Ada')).toEqual({ valid: true, value: 'Ada' })
		expect(or.validate(37)).toEqual({ valid: true, value: 37 })
		expect(or.async).toBe(false)
	})

	it('keeps the first successful output when multiple object alternatives match', () => {
		const or = use([object({ name: string }), object({ name: string, age: number })])
		const input = { name: 'Ada', age: 37 }
		const output = or.assert(input)
		expect(output).toEqual({ name: 'Ada' })
		expect(output).not.toBe(input)
	})

	it('validates later alternatives against the original input, not earlier intermediate outputs', () => {
		const defaultNumber = defaultType.use('default')(number.gt(2), 1)
		const or = use([defaultNumber, optionalType.use('optional')(string)])
		expect(or.validate(undefined)).toEqual({ valid: true, value: undefined })
	})

	it('retains three errors from one branch and two from another without merging shared paths', () => {
		const or = use([object({ name: string, age: number, city: string }), object({ name: number, email: string })])
		expect(or.validate({ name: null, age: 'old', city: 37, email: 1 })).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['$or', 0, 'name'], messages: ['is not a string'] },
					{ path: ['$or', 0, 'age'], messages: ['is not a number'] },
					{ path: ['$or', 0, 'city'], messages: ['is not a string'] },
					{ path: ['$or', 1, 'name'], messages: ['is not a number'] },
					{ path: ['$or', 1, 'email'], messages: ['is not a string'] },
				],
			},
		})
	})

	it('distinguishes object and list branch failures, including array element paths', () => {
		const or = use([object({ name: string }), list(number)])
		expect(or.validate({ name: 42 })).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['$or', 0, 'name'], messages: ['is not a string'] },
					{ path: ['$or', 1], messages: ['is not an array'] },
				],
			},
		})
		expect(or.validate([1, 'bad'])).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['$or', 0], messages: ['is not an object'] },
					{ path: ['$or', 1, 1], messages: ['is not a number'] },
				],
			},
		})
	})

	it('composes branch prefixes with parent object/list paths and nested Or branches', () => {
		const nested = object({ items: list(use([object({ name: string }), list(number)])) })
		expect(nested.validate({ items: [{ name: 42 }] })).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['items', 0, '$or', 0, 'name'], messages: ['is not a string'] },
					{ path: ['items', 0, '$or', 1], messages: ['is not an array'] },
				],
			},
		})
		expect(use([use([string, number]), object({ name: string })]).validate(true)).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['$or', 0, '$or', 0], messages: ['is not a string'] },
					{ path: ['$or', 0, '$or', 1], messages: ['is not a number'] },
					{ path: ['$or', 1], messages: ['is not an object'] },
				],
			},
		})
	})

	it('never invokes later alternatives after a synchronous success and propagates reached exceptions', () => {
		const failure = new Error('reached alternative')
		const throwingType = Type.from<TypeAuthoring<never, [], false, Record<never, never>>>({
			async: false,
			arguments: [],
			guarantee: Guarantee.none(),
			compile: () => () => {
				throw failure
			},
		})
		const throwing = throwingType.use('throwing')()
		expect(use([number, throwing]).assert(37)).toBe(37)
		expect(() => use([throwing, number]).validate(37)).toThrow(failure)
	})

	it('awaits alternatives sequentially, preserves async outputs, and stops after success', async () => {
		const asyncStringType = Type.from<TypeAuthoring<string, [], true, Record<never, never>>>({
			async: true,
			arguments: [],
			guarantee: Guarantee.none(),
			compile: () => async (value, execution) => {
				const input = await Promise.resolve(value)
				return typeof input === 'string'
					? execution.valid(input.toUpperCase())
					: execution.invalid([{ path: [], messages: ['is not an async string'] }])
			},
		})
		const asyncString = asyncStringType.use('asyncString')()
		const failure = new Error('later alternative must not run')
		const throwingType = Type.from<TypeAuthoring<never, [], false, Record<never, never>>>({
			async: false,
			arguments: [],
			guarantee: Guarantee.none(),
			compile: () => () => {
				throw failure
			},
		})
		const or = use([number, asyncString, throwingType.use('throwing')()])
		expectTypeOf(or.async).toEqualTypeOf<true>()
		expect(or.async).toBe(true)
		expect(await or.assertAsync('Ada')).toBe('ADA')
		expect(await or.assertAsync(37)).toBe(37)
		expect(await use([asyncString, number]).assertAsync(37)).toBe(37)
		expect(await use([number, asyncString]).validateAsync(true)).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['$or', 0], messages: ['is not a number'] },
					{ path: ['$or', 1], messages: ['is not an async string'] },
				],
			},
		})
	})

	it('fails an empty alternative list and retains branches with no child diagnostics', () => {
		const empty = use([])
		expectTypeOf(empty.assert).returns.toEqualTypeOf<never>()
		expect(empty.validate('Ada')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['does not match any schema'] }] },
		})
		const silentType = Type.from<TypeAuthoring<never, [], false, Record<never, never>>>({
			async: false,
			arguments: [],
			guarantee: Guarantee.none(),
			compile: () => (_value, execution) => execution.invalid([]),
		})
		expect(use([silentType.use('silent')(), number]).validate(true)).toMatchObject({
			valid: false,
			error: {
				errors: [
					{ path: ['$or', 0], messages: ['does not match this schema'] },
					{ path: ['$or', 1], messages: ['is not a number'] },
				],
			},
		})
	})
}
