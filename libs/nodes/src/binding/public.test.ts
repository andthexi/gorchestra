import { describe, expectTypeOf, it } from 'vitest'

import { Binding } from '@gorchestra/nodes'

type InstructionOf<B> = B extends Binding<infer I, unknown> ? I : never
type ValueOf<B> = B extends Binding<unknown, infer V> ? V : never

describe('@gorchestra/nodes literal Bindings', () => {
	it('retains exact primitive instructions and inline nested tuple literals', () => {
		const primitive = Binding.literal('Draft')
		const nested = Binding.literal({ document: 'Draft', flags: [true, false] })
		expectTypeOf(primitive).toEqualTypeOf<Binding<{ readonly bind: 'literal'; readonly value: 'Draft' }, 'Draft'>>()
		expectTypeOf(nested).toEqualTypeOf<
			Binding<
				{
					readonly bind: 'literal'
					readonly value: { readonly document: 'Draft'; readonly flags: readonly [true, false] }
				},
				{ document: 'Draft'; flags: [true, false] }
			>
		>()
		expectTypeOf<ValueOf<typeof nested>>().toExtend<{ document: string; flags: boolean[] }>()
	})

	it('accepts readonly containers without widening literal values or tuple positions', () => {
		const source = { document: 'Draft', flags: [true, false] } as const
		const literal = Binding.literal(source)
		expectTypeOf(literal).toBeObject()
		expectTypeOf<InstructionOf<typeof literal>>().toEqualTypeOf<{
			readonly bind: 'literal'
			readonly value: typeof source
		}>()
		expectTypeOf<ValueOf<typeof literal>>().toEqualTypeOf<{ document: 'Draft'; flags: [true, false] }>()
		const title = Binding.literal({ title: 'Draft' } as const)
		expectTypeOf(title).toEqualTypeOf<
			Binding<{ readonly bind: 'literal'; readonly value: { readonly title: 'Draft' } }, { title: 'Draft' }>
		>()
		expectTypeOf<ValueOf<typeof title>>().toExtend<{ title: string }>()
	})

	it('retains already widened types and recursively mutable optional properties', () => {
		const widenedValue: { document: string; flags: boolean[] } = { document: 'Draft', flags: [true, false] }
		const widened = Binding.literal(widenedValue)
		expectTypeOf(widened).toEqualTypeOf<
			Binding<{ readonly bind: 'literal'; readonly value: typeof widenedValue }, typeof widenedValue>
		>()
		type Optional = { readonly title: string; readonly note?: { readonly tags: readonly string[] } }
		const optionalValue: Optional = { title: 'Draft' }
		const optional = Binding.literal(optionalValue)
		expectTypeOf(optional).toEqualTypeOf<
			Binding<
				{ readonly bind: 'literal'; readonly value: Optional },
				{ title: string; note?: { tags: string[] } }
			>
		>()
	})

	it('preserves readonly array element unions and optional tuple positions', () => {
		const array: readonly ('Draft' | 'Review')[] = ['Draft', 'Review']
		const tuple: readonly [title: 'Draft', reviewed?: boolean] = ['Draft']
		const arrayLiteral = Binding.literal(array)
		const tupleLiteral = Binding.literal(tuple)
		expectTypeOf(arrayLiteral).toEqualTypeOf<
			Binding<{ readonly bind: 'literal'; readonly value: typeof array }, ('Draft' | 'Review')[]>
		>()
		expectTypeOf(tupleLiteral).toEqualTypeOf<
			Binding<{ readonly bind: 'literal'; readonly value: typeof tuple }, [title: 'Draft', reviewed?: boolean]>
		>()
	})
})

function bindingRejections() {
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
	// @ts-expect-error callers cannot select an arbitrary receiving type
	const invalidReceiving: Binding<unknown, number> = Binding.literal('Draft')
	void invalidReceiving
	const literal = Binding.literal('Draft')
	// @ts-expect-error the declaration-preserved generic marker is not public
	void literal.bindingType
	// @ts-expect-error instruction precision cannot widen to an unrelated literal
	const wrongInstruction: Binding<{ readonly bind: 'literal'; readonly value: 'Other' }, string> = literal
	void wrongInstruction
	// @ts-expect-error structural objects cannot forge the protected Binding marker
	const forged: typeof literal = {}
	void forged
}
void bindingRejections
