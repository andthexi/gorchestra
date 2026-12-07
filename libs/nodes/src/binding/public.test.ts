import { describe, expectTypeOf, it } from 'vitest'

import { Binding, LiteralBinding } from '@gorchestra/nodes'

type ValueOf<B> = B extends Binding<infer V, unknown> ? V : never

describe('@gorchestra/nodes literal Bindings', () => {
	it('retains exact primitive values and inline nested tuple literals', () => {
		const primitive = Binding.literal('Draft')
		const nested = Binding.literal({ document: 'Draft', flags: [true, false] })
		expectTypeOf(primitive).toEqualTypeOf<LiteralBinding<'Draft', unknown>>()
		expectTypeOf(nested).toEqualTypeOf<LiteralBinding<{ document: 'Draft'; flags: [true, false] }, unknown>>()
		expectTypeOf<ValueOf<typeof nested>>().toExtend<{ document: string; flags: boolean[] }>()
	})

	it('accepts readonly containers without widening literal values or tuple positions', () => {
		const source = { document: 'Draft', flags: [true, false] } as const
		const literal = Binding.literal(source)
		expectTypeOf(literal).toBeObject()
		expectTypeOf<ValueOf<typeof literal>>().toEqualTypeOf<{ document: 'Draft'; flags: [true, false] }>()
		const title = Binding.literal({ title: 'Draft' } as const)
		expectTypeOf(title).toEqualTypeOf<LiteralBinding<{ title: 'Draft' }, unknown>>()
		expectTypeOf<ValueOf<typeof title>>().toExtend<{ title: string }>()
	})

	it('retains already widened types and recursively mutable optional properties', () => {
		const widenedValue: { document: string; flags: boolean[] } = { document: 'Draft', flags: [true, false] }
		const widened = Binding.literal(widenedValue)
		expectTypeOf(widened).toEqualTypeOf<LiteralBinding<typeof widenedValue, unknown>>()
		type Optional = { readonly title: string; readonly note?: { readonly tags: readonly string[] } }
		const optionalValue: Optional = { title: 'Draft' }
		const optional = Binding.literal(optionalValue)
		expectTypeOf(optional).toEqualTypeOf<LiteralBinding<{ title: string; note?: { tags: string[] } }, unknown>>()
	})

	it('preserves readonly array element unions and optional tuple positions', () => {
		const array: readonly ('Draft' | 'Review')[] = ['Draft', 'Review']
		const tuple: readonly [title: 'Draft', reviewed?: boolean] = ['Draft']
		const arrayLiteral = Binding.literal(array)
		const tupleLiteral = Binding.literal(tuple)
		expectTypeOf(arrayLiteral).toEqualTypeOf<LiteralBinding<('Draft' | 'Review')[], unknown>>()
		expectTypeOf(tupleLiteral).toEqualTypeOf<LiteralBinding<[title: 'Draft', reviewed?: boolean], unknown>>()
	})
})

function bindingRejections() {
	// @ts-expect-error whole undefined is not a literal value
	Binding.literal(undefined)
	// @ts-expect-error literal construction cannot bypass the JSON factory
	new LiteralBinding(undefined)
	const nestedUndefined: { nested: { value: string | undefined } } = { nested: { value: undefined } }
	// @ts-expect-error nested undefined is not JSON
	Binding.literal(nestedUndefined)
	// @ts-expect-error functions are not JSON
	Binding.literal({ nested: () => 'value' })
	const nestedFunctions: { nested: (() => string)[] } = { nested: [() => 'value'] }
	// @ts-expect-error typed nested functions are not JSON
	Binding.literal(nestedFunctions)
	// @ts-expect-error bigint is not JSON
	Binding.literal({ nested: 1n })
	const nestedBigints: { readonly nested: readonly bigint[] } = { nested: [1n] }
	// @ts-expect-error typed nested bigint is not JSON
	Binding.literal(nestedBigints)
	class JsonWrapper {
		toJSON(): string {
			return 'wrapped'
		}
	}
	// @ts-expect-error serialization hooks do not make a class a JSON value
	Binding.literal(new JsonWrapper())
	const nestedWrapper: { nested: JsonWrapper } = { nested: new JsonWrapper() }
	// @ts-expect-error typed nested serialization hooks do not make an object JSON
	Binding.literal(nestedWrapper)
	// @ts-expect-error literal values stay fixed to the inferred Value type
	const invalidReceiving: Binding<number, unknown> = Binding.literal('Draft')
	void invalidReceiving
	// @ts-expect-error explicit value generics cannot choose an unrelated receiving type
	Binding.literal<number>('Draft')
	const literal = Binding.literal('Draft')
	// @ts-expect-error the declaration-preserved generic marker is not public
	void literal.bindingType
	// @ts-expect-error legacy instruction type is not a Binding value or accumulator
	const wrongInstruction: Binding<{ readonly bind: 'literal'; readonly value: 'Other' }, string> = literal
	void wrongInstruction
	// @ts-expect-error structural objects cannot forge the protected Binding marker
	const forged: typeof literal = {}
	void forged
}
void bindingRejections
