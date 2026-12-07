import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Binding, ObjectBinding, ArrayBinding, Node, type BindingFactory, type DeepReadonly } from '@gorchestra/nodes'

type ValueOf<B> = B extends Binding<infer V, never> ? V : never

it('infers recursive exact object members and inline array tuples independently of receivers', () => {
	const checkedOnly = (b: BindingFactory<{ input: { title: string }; steps: { reviewed: { output: boolean } } }>) => {
		const object = b.object({
			document: b.input(['title']),
			approved: b.step('reviewed', 'output'),
			nested: b.object({
				tuple: b.array([b.literal('fixed'), b.input(['title']), b.step('reviewed', 'output')]),
			}),
		})
		const array = b.array([b.input(['title']), b.step('reviewed', 'output'), b.literal({ tags: ['a', 'b'] })])
		expectTypeOf<ValueOf<typeof object>>().toEqualTypeOf<{
			document: string
			approved: boolean
			nested: { tuple: ['fixed', string, boolean] }
		}>()
		expectTypeOf<ValueOf<typeof array>>().toEqualTypeOf<[string, boolean, { tags: ['a', 'b'] }]>()
		expect(object).toBeInstanceOf(ObjectBinding)
		expect(array).toBeInstanceOf(ArrayBinding)
		const readonlyFields = { title: b.literal('Draft') } as const
		const readonlyItems = [b.literal('Draft'), b.literal(true)] as const
		const fields = b.object(readonlyFields)
		const items = b.array(readonlyItems)
		expectTypeOf<ValueOf<typeof fields>>().toEqualTypeOf<{ title: 'Draft' }>()
		expectTypeOf<ValueOf<typeof items>>().toEqualTypeOf<['Draft', true]>()
		void [fields, items]
		const widened: Binding<string | boolean>[] = [Binding.literal('Draft'), Binding.literal(true)]
		const list = b.array(widened)
		expectTypeOf<ValueOf<typeof list>>().toEqualTypeOf<(string | boolean)[]>()
		void list
		const emptyObject = b.object({})
		const emptyArray = b.array([])
		expectTypeOf<ValueOf<typeof emptyObject>>().toEqualTypeOf<Record<never, never>>()
		expectTypeOf<ValueOf<typeof emptyArray>>().toEqualTypeOf<[]>()
		void [emptyObject, emptyArray]
	}
	void checkedOnly
})

it('checks custom member contexts and rejects values, async members and receiving widening', () => {
	class Custom extends Binding<string, { input: string }> {
		override getValue(a: DeepReadonly<{ input: string }>): string {
			return a.input
		}
	}
	const custom = new Custom()
	const declared = Node.sequence({
		input: v.string(),
		output: v.object({ document: v.string() }),
		returns: (b) => b.object({ document: custom }),
	})
	expect(declared).toBeInstanceOf(Node)
	const checkedOnly = () => {
		class NonJSON extends Binding<undefined> {
			override getValue(): undefined {
				return undefined
			}
		}
		declared.returns(v.string(), (b) => {
			// @ts-expect-error undefined member cannot be assembled as JSON
			b.object({ value: new NonJSON() })
			// @ts-expect-error undefined array member cannot be assembled as JSON
			b.array([new NonJSON()])
			return b.input()
		})
		Node.sequence({
			output: v.string(),
			returns: (b) => {
				// @ts-expect-error custom member requires unavailable input
				b.object({ member: custom })
				// @ts-expect-error custom array member requires unavailable input
				b.array([custom])
				// @ts-expect-error object member must be Binding
				b.object({ member: 'raw' })
				// @ts-expect-error array member must be Binding
				b.array([undefined])
				// @ts-expect-error Promise is not a Binding
				b.array([Promise.resolve(Binding.literal('Draft'))])
				return b.literal('Draft')
			},
		})
		// @ts-expect-error assembled value cannot widen receiving contract
		declared.returns(v.object({ document: v.boolean() }), (b) => b.object({ document: b.input() }))
		// @ts-expect-error object constructor is nonpublic
		new ObjectBinding({})
		// @ts-expect-error array constructor is nonpublic
		new ArrayBinding([])
		declared.returns(v.string(), (b) => {
			// @ts-expect-error composites accept no path argument
			b.object({ value: b.input() }, [])
			// @ts-expect-error composites accept no path argument
			b.array([b.input()], [])
			return b.input()
		})
	}
	void checkedOnly
})

it('validates member containers without evaluation and retains their original live member identities', () => {
	let calls = 0
	class Custom extends Binding<string> {
		override getValue(): string {
			calls += 1
			return 'Live'
		}
	}
	const custom = new Custom()
	const base = Node.sequence({ output: v.string(), returns: (b) => b.literal('Draft') })
	const forged: unknown = Object.create(Binding.prototype)
	for (const invalid of [
		null,
		[],
		'raw',
		Promise.resolve({}),
		new Date(),
		{ x: undefined },
		{ x: {} },
		{ x: forged },
		{ x: Promise.resolve(custom) },
	])
		expect(() =>
			base.returns(
				v.object({}),
				(b) =>
					Reflect.apply(b.object.bind(b), b, [invalid]) as Binding<
						Record<string, string>,
						{ steps: Record<never, never> }
					>,
			),
		).toThrow(TypeError)
	for (const invalid of [null, {}, 'raw', [undefined], [{}], [forged], [Promise.resolve(custom)]])
		expect(() =>
			base.returns(
				v.array(v.string()),
				(b) =>
					Reflect.apply(b.array.bind(b), b, [invalid]) as Binding<string[], { steps: Record<never, never> }>,
			),
		).toThrow(TypeError)
	const fields = { ['__proto__']: custom }
	const items: Binding<string>[] = [custom]
	expect(() =>
		base.returns(
			v.object({}),
			(b) =>
				Reflect.apply(b.object.bind(b), b, [fields, []]) as Binding<
					Record<string, string>,
					{ steps: Record<never, never> }
				>,
		),
	).toThrow(TypeError)
	expect(() =>
		base.returns(
			v.array(v.string()),
			(b) => Reflect.apply(b.array.bind(b), b, [items, []]) as Binding<string[], { steps: Record<never, never> }>,
		),
	).toThrow(TypeError)
	let object: ObjectBinding<{ ['__proto__']: string }, { steps: Record<never, never> }> | undefined
	let array: ArrayBinding<string[], { steps: Record<never, never> }> | undefined
	base.returns(v.object({}), (b) => {
		object = b.object(fields)
		return object
	})
	base.returns(v.array(v.string()), (b) => {
		array = b.array(items)
		return array
	})
	fields['__proto__'] = Binding.literal('Changed')
	items[0] = Binding.literal('Changed')
	expect(calls).toBe(0)
	expect(Object.isFrozen(custom)).toBe(false)
	expect(object?.getValue({ steps: {} })).toEqual({ ['__proto__']: 'Live' })
	expect(array?.getValue({ steps: {} })).toEqual(['Live'])
	expect(calls).toBe(2)
})
