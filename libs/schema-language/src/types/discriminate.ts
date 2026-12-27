import type { Runnable, SchemaValue, TypeAuthoring, ValidatorFn } from '@gorchestra/schema'
import { Argument, Guarantee, Type, Use } from '@gorchestra/schema'

import type { ChildSchema } from '../utils/composite.js'
import { childArgument } from '../utils/composite.js'

type DiscriminateValue<Schemas extends Record<string, ChildSchema>> = SchemaValue<Schemas[keyof Schemas]>

export const discriminateType = Type.composite<
	<const Schemas extends Record<string, ChildSchema>>(
		key: string,
		schemas: Schemas,
	) => ReturnType<
		TypeAuthoring<
			SchemaValue<Schemas[keyof Schemas]>,
			[key: string, schemas: Schemas],
			string extends keyof Schemas
				? boolean
				: true extends {
							[Name in keyof Schemas]: [Schemas[Name]['async']] extends [true] ? true : false
					  }[keyof Schemas]
					? true
					: true extends {
								[Name in keyof Schemas]: boolean extends Schemas[Name]['async'] ? true : false
						  }[keyof Schemas]
						? boolean
						: false,
			Record<never, never>
		>
	>
>(
	{
		label: 'Discriminate',
		async: false,
		arguments: [
			Argument.string({ label: 'Discriminant key' }),
			Argument.record(childArgument, { label: 'Variant schemas' }),
		],
		guarantee: Guarantee.none(),
		compile:
			<const Schemas extends Record<string, ChildSchema>>(
				key: string,
				schemas: Schemas,
			): ValidatorFn<DiscriminateValue<Schemas>, false> =>
			(value, execution) => {
				if (value === null || typeof value !== 'object' || Array.isArray(value))
					return execution.invalid([{ path: [], messages: ['is not an object'] }])
				if (!Object.hasOwn(value, key))
					return execution.invalid([{ path: [key], messages: ['is missing a discriminant'] }])

				const discriminant = (value as Record<string, unknown>)[key]
				if (typeof discriminant !== 'string')
					return execution.invalid([{ path: [key], messages: ['discriminant is not a string'] }])
				if (!Object.hasOwn(schemas, discriminant))
					return execution.invalid([{ path: [key], messages: ['has no matching schema'] }])

				const schema = schemas[discriminant]
				if (schema === undefined || !(schema instanceof Use))
					return execution.invalid([{ path: [key], messages: ['has no matching schema'] }])
				return execution.run(schema as Runnable<DiscriminateValue<Schemas>, boolean>, value)
			},
	},
	(_key, schemas: Readonly<Record<string, ChildSchema>>) => Object.values(schemas).some((schema) => schema.async),
)

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { objectType } = await import('./object.js')
	const { isType } = await import('./is.js')
	const { stringType } = await import('./string/index.js')
	const { numberType } = await import('./number/index.js')
	const { defaultType } = await import('./default.js')
	const use = discriminateType.use('discriminate')
	const object = objectType.use('object')
	const is = isType.use('is')
	const string = stringType.use('string')()
	const number = numberType.use('number')()
	const schemas = {
		person: object({ kind: is('person'), name: string }),
		score: object({ kind: is('score'), points: number }),
	}

	it('runs only the selected Schema on the whole object and infers its output union', () => {
		const discriminate = use('kind', schemas)
		const input = { kind: 'person', name: 'Ada', extra: true }
		const output = discriminate.assert(input)
		expectTypeOf(output).toEqualTypeOf<{ kind: 'person'; name: string } | { kind: 'score'; points: number }>()
		expect(output).toEqual({ kind: 'person', name: 'Ada' })
		expect(output).not.toBe(input)
		expect(discriminate.assert({ kind: 'score', points: 98 })).toEqual({ kind: 'score', points: 98 })
		expect(discriminate.async).toBe(false)
	})

	it('rejects non-objects, including null and arrays', () => {
		for (const value of [undefined, null, 1, true, 'person', [], () => undefined])
			expect(use('kind', schemas).validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not an object'] }] },
			})
	})

	it('requires an own discriminant property', () => {
		const inherited: unknown = Object.create({ kind: 'person' })
		for (const value of [{ name: 'Ada' }, inherited])
			expect(use('kind', schemas).validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: ['kind'], messages: ['is missing a discriminant'] }] },
			})
	})

	it('rejects non-string and unknown discriminants without prototype lookup', () => {
		for (const kind of [undefined, null, 1, true, Symbol('person'), ['person'], { toString: () => 'person' }])
			expect(use('kind', schemas).validate({ kind })).toMatchObject({
				valid: false,
				error: { errors: [{ path: ['kind'], messages: ['discriminant is not a string'] }] },
			})
		for (const kind of ['unknown', 'toString', 'constructor', '__proto__'])
			expect(use('kind', schemas).validate({ kind })).toMatchObject({
				valid: false,
				error: { errors: [{ path: ['kind'], messages: ['has no matching schema'] }] },
			})
		expect(use('kind', {}).validate({ kind: 'person' })).toMatchObject({
			valid: false,
			error: { errors: [{ path: ['kind'], messages: ['has no matching schema'] }] },
		})
	})

	it('supports explicitly registered constructor and empty-string keys', () => {
		const discriminate = use('kind', {
			constructor: object({ kind: is('constructor') }),
			'': object({ kind: is('') }),
		})
		expect(discriminate.assert({ kind: 'constructor' })).toEqual({ kind: 'constructor' })
		expect(discriminate.assert({ kind: '' })).toEqual({ kind: '' })
	})

	it('preserves selected child outputs and nested diagnostic paths', () => {
		const discriminate = use('kind', {
			person: object({
				kind: is('person'),
				name: defaultType.use('default')(string, 'Ada'),
				details: object({ age: number }),
			}),
		})
		expect(discriminate.assert({ kind: 'person', details: { age: 37 } })).toEqual({
			kind: 'person',
			name: 'Ada',
			details: { age: 37 },
		})
		expect(discriminate.validate({ kind: 'person', details: { age: '37' } })).toMatchObject({
			valid: false,
			error: { errors: [{ path: ['details', 'age'], messages: ['is not a number'] }] },
		})
	})

	it('propagates any registered async capability and preserves selected async outputs', async () => {
		const asyncType = Type.from<TypeAuthoring<string, [], true, Record<never, never>>>({
			label: 'Async variant',
			async: true,
			arguments: [],
			guarantee: Guarantee.none(),
			compile: () => async (_value, execution) => execution.valid(await Promise.resolve('async output')),
		})
		const discriminate = use('kind', { ...schemas, async: asyncType.use('asyncVariant')() })
		expectTypeOf(discriminate.async).toEqualTypeOf<true>()
		expect(discriminate.async).toBe(true)
		expect(await discriminate.assertAsync({ kind: 'async' })).toBe('async output')
		expect(await discriminate.assertAsync({ kind: 'person', name: 'Ada' })).toEqual({ kind: 'person', name: 'Ada' })
		expect(await discriminate.validateAsync({ kind: 'unknown' })).toMatchObject({
			valid: false,
			error: { errors: [{ path: ['kind'], messages: ['has no matching schema'] }] },
		})
	})
}
