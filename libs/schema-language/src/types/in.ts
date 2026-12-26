import type { SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Type } from '@gorchestra/schema'

import type { LiteralValue } from './__arguments.js'
import { errMessage, literalValues } from './__arguments.js'

export const inType = Type.from<
	<const Values extends readonly LiteralValue[]>(
		values: Values,
		err?: string,
	) => ReturnType<TypeAuthoring<Values[number], [values: Values, err?: string], false, Record<never, never>>>
>({
	label: 'In',
	arguments: [literalValues, errMessage],
	async: false,
	compile:
		<const Values extends readonly LiteralValue[]>(values: Values, err = 'is not an allowed value') =>
		(value, ctx) =>
			values.some((expected) => value === expected)
				? ctx.valid(value as Values[number])
				: ctx.invalid([{ path: [], messages: [err] }]),
})

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const create = inType.use('in')

	it('infers exact heterogeneous member unions with no Rules', () => {
		const schema = create([2, 'hello', true, null])
		expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<2 | 'hello' | true | null>()
		expectTypeOf<typeof schema.async>().toEqualTypeOf<false>()
		expect(inType.rules).toEqual({})
		for (const value of [2, 'hello', true, null]) expect(schema.validate(value)).toEqual({ valid: true, value })
		const zero = create([0]).assert(-0)
		expect(Object.is(zero, -0)).toBe(true)
	})

	it('rejects nonmembers without coercion and respects error messages', () => {
		const schema = create([2, 'hello', true, null])
		for (const value of [0, false, '2', 'missing', undefined, {}])
			expect(schema.validate(value)).toMatchObject({ valid: false })
		expect(create(['yes'], 'Expected yes').validate('no')).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: ['Expected yes'] }] },
		})
		expect(create([1], '').validate(2)).toMatchObject({
			valid: false,
			error: { errors: [{ path: [], messages: [''] }] },
		})
	})

	it('allows empty member lists as always-invalid never contracts', () => {
		const empty = create([])
		expectTypeOf<SchemaValue<typeof empty>>().toEqualTypeOf<never>()
		for (const value of [undefined, null, 0, true, 'hello'])
			expect(empty.validate(value)).toMatchObject({
				valid: false,
				error: { errors: [{ path: [], messages: ['is not an allowed value'] }] },
			})
	})

	it('validates and snapshots members at binding without mutating the caller array', async () => {
		const { ValidationError } = await import('@gorchestra/schema')
		const values = [1, 2]
		const schema = create(values)
		expect(values).toEqual([1, 2])
		values[0] = 3
		values.push(4)
		expect(schema.assert(1)).toBe(1)
		expect(schema.validate(3)).toMatchObject({ valid: false })
		expect(schema.describe().arguments).toEqual([[1, 2]])
		class AliasedMembers extends Array<number> {
			override slice(): number[] {
				return this
			}
		}
		const aliased = new AliasedMembers(1, 2)
		const isolated = create(aliased)
		aliased[0] = 3
		expect(isolated.assert(1)).toBe(1)
		expect(isolated.validate(3)).toMatchObject({ valid: false })
		expect(isolated.describe().arguments).toEqual([[1, 2]])
		for (const value of [Infinity, -Infinity, NaN]) expect(() => create([value])).toThrow(ValidationError)
		const sparse: number[] = []
		sparse.length = 1
		expect(() => create(sparse)).toThrow(ValidationError)
	})
}
