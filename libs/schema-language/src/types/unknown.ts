import type { SchemaValue, TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

export const unknownType = Type.from<TypeAuthoring<unknown, [], false, Record<never, never>>>({
	label: 'Unknown',
	async: false,
	arguments: [],
	guarantee: Guarantee.none(),
	compile: () => (value, ctx) => ctx.valid(value),
})

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const schema = unknownType.use('unknown')()

	it('accepts every value without changing its identity', () => {
		expectTypeOf<SchemaValue<typeof schema>>().toEqualTypeOf<unknown>()
		expectTypeOf<typeof schema.async>().toEqualTypeOf<false>()
		for (const value of [
			undefined,
			null,
			false,
			true,
			0,
			-0,
			NaN,
			Infinity,
			-Infinity,
			12n,
			'',
			'value',
			Symbol('value'),
			() => 'value',
			[],
			new Array(2),
			{},
			Object.create(null),
			new Date(0),
			new Map(),
			new Set(),
			Promise.resolve(1),
		]) {
			const result = schema.validate(value)
			if (!result.valid) throw new Error('Expected unknown acceptance')
			expect(result.value).toBe(value)
		}
	})

	it('does not inspect properties or invoke thenables', () => {
		const opaque = new Proxy(
			{},
			{
				get: () => {
					throw new Error('Unexpected property read')
				},
				ownKeys: () => {
					throw new Error('Unexpected key inspection')
				},
				getPrototypeOf: () => {
					throw new Error('Unexpected prototype inspection')
				},
			},
		)
		const thenable = {
			get then() {
				throw new Error('Unexpected thenable inspection')
			},
		}
		for (const value of [opaque, thenable]) {
			const result = schema.validate(value)
			if (!result.valid) throw new Error('Expected opaque acceptance')
			expect(result.value).toBe(value)
		}
	})
}
