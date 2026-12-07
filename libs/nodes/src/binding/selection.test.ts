import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { InputBinding, StepBinding, Node, type Binding, type BindingFactory } from '@gorchestra/nodes'

type ValueOf<B> = B extends Binding<infer V, never> ? V : never

it('derives factory input, step and channel capabilities from the actual Sequence scope', () => {
	const child = Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const receiving = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_ctx, i) => ({ status: 'success', value: i.input }),
	})
	const declared = Node.sequence({
		input: v.object({ title: v.string() }),
		output: v.string(),
		returns: (b) => {
			const selected = b.input(['title'])
			expectTypeOf<ValueOf<typeof selected>>().toEqualTypeOf<string>()
			expect(selected).toBeInstanceOf(InputBinding)
			return selected
		},
	})
		.step('noInput', child)
		.step('withInput', receiving, (b) => b.input(['title']))
	expect(
		declared.returns(v.string(), (b) => {
			const selected = b.step('withInput', 'input')
			expect(selected).toBeInstanceOf(StepBinding)
			return selected
		}),
	).toBeInstanceOf(Node)
	const checkedOnly = () => {
		Node.sequence({
			output: v.string(),
			returns: (b) => {
				// @ts-expect-error no input method on no-input factory
				void b.input
				// @ts-expect-error initial return has no prior step IDs
				b.step('future', 'output')
				return b.literal('Draft')
			},
		})
		declared.returns(v.string(), (b) => {
			// @ts-expect-error no-input child has no input channel
			b.step('noInput', 'input')
			// @ts-expect-error unknown step ID
			b.step('future', 'output')
			// @ts-expect-error unknown channel
			b.step('withInput', 'error')
			return b.literal('Draft')
		})
		// @ts-expect-error receiver cannot widen a boolean selection
		declared.returns(v.string(), (b) => b.step('noInput', 'output'))
		// @ts-expect-error selector construction is private
		new InputBinding([])
		// @ts-expect-error selector construction is private
		new StepBinding('id', 'output', [])
	}
	void checkedOnly
})

it('preserves whole, optional, readonly and union values without dropping incompatible variants', () => {
	type Input = {
		readonly title: string
		readonly note?: { readonly approved: boolean }
		readonly variants: { status: 'a'; ticket: string } | { status: 'b'; count: number }
		readonly nullable: { title: string } | null
	}
	const checkedOnly = (
		b: BindingFactory<{ input: Input; steps: Record<never, never> }>,
		segment: 'title' | 'note',
	) => {
		const whole = b.input()
		const empty = b.input([])
		const optional = b.input(['note'])
		const nested = b.input(['note', 'approved'])
		const union = b.input(['variants', 'status'])
		const nullable = b.input(['nullable'])
		expectTypeOf<ValueOf<typeof whole>>().toEqualTypeOf<{
			title: string
			note?: { approved: boolean }
			variants: Input['variants']
			nullable: Input['nullable']
		}>()
		expectTypeOf<ValueOf<typeof empty>>().toEqualTypeOf<ValueOf<typeof whole>>()
		expectTypeOf<ValueOf<typeof optional>>().toEqualTypeOf<{ approved: boolean }>()
		expectTypeOf<ValueOf<typeof nested>>().toEqualTypeOf<boolean>()
		expectTypeOf<ValueOf<typeof union>>().toEqualTypeOf<'a' | 'b'>()
		expectTypeOf<ValueOf<typeof nullable>>().toEqualTypeOf<{ title: string } | null>()
		const mixed = b.input([segment])
		void [whole, empty, optional, nested, union, nullable, mixed]
		expectTypeOf<ValueOf<typeof mixed>>().toEqualTypeOf<string | { approved: boolean }>()
		// @ts-expect-error every union variant must support path
		b.input(['variants', 'ticket'])
		// @ts-expect-error nullable intermediate blocks further traversal
		b.input(['nullable', 'title'])
		// @ts-expect-error one invalid alternative cannot be discarded
		b.input(['title' as 'title' | 'missing'])
		// @ts-expect-error primitive strings are not indexable
		b.input(['title', 0])
	}
	void checkedOnly
})

it('infers fixed, optional, rest and ordinary array positions plus dictionary segments', () => {
	type Input = {
		fixed: readonly ['a', 7, true]
		optional: readonly ['a', reviewed?: boolean]
		rest: readonly ['a', ...number[]]
		array: readonly { title: string }[]
		dict: Readonly<Record<string, { done: boolean }>>
		finite: Record<'a' | 'b', number>
	}
	const checkedOnly = (
		b: BindingFactory<{ input: Input; steps: Record<never, never> }>,
		index: number,
		key: string,
	) => {
		const first = b.input(['fixed', 0])
		const last = b.input(['fixed', -1])
		const optional = b.input(['optional', 1])
		const optionalLast = b.input(['optional', -1])
		const rest = b.input(['rest', 1])
		const restLast = b.input(['rest', -1])
		const array = b.input(['array', index, 'title'])
		const explicitDictionary = b.input<readonly ['dict', string, 'done']>(['dict', key, 'done'])
		const dictionary = b.input(['dict', key, 'done'])
		const known: readonly ['fixed', 1] = ['fixed', 1]
		const stored = b.input(known)
		void [first, last, optional, optionalLast, rest, restLast, array, explicitDictionary, dictionary, stored]
		expectTypeOf<ValueOf<typeof first>>().toEqualTypeOf<'a'>()
		expectTypeOf<ValueOf<typeof last>>().toEqualTypeOf<true>()
		expectTypeOf<ValueOf<typeof optional>>().toEqualTypeOf<boolean>()
		expectTypeOf<ValueOf<typeof optionalLast>>().toEqualTypeOf<'a' | boolean>()
		expectTypeOf<ValueOf<typeof rest>>().toEqualTypeOf<number>()
		expectTypeOf<ValueOf<typeof restLast>>().toEqualTypeOf<'a' | number>()
		expectTypeOf<ValueOf<typeof array>>().toEqualTypeOf<string>()
		expectTypeOf<ValueOf<typeof dictionary>>().toEqualTypeOf<boolean>()
		expectTypeOf<ValueOf<typeof explicitDictionary>>().toEqualTypeOf<boolean>()
		expectTypeOf<ValueOf<typeof stored>>().toEqualTypeOf<7>()
		// @ts-expect-error fixed tuple out of range
		b.input(['fixed', 3])
		// @ts-expect-error fixed tuple negative out of range
		b.input(['fixed', -4])
		// @ts-expect-error optional tuple out of described range
		b.input(['optional', 2])
		// @ts-expect-error tuple cannot infer dynamic position
		b.input(['fixed', index])
		// @ts-expect-error fractional numeric literal invalid
		b.input(['array', 1.5])
		// @ts-expect-error finite object cannot accept broad string
		b.input(['finite', key])
		const widened: (string | number)[] = ['array', 0, 'title']
		// @ts-expect-error arbitrary widened path cannot establish traversal
		b.input(widened)
	}
	void checkedOnly
})

it('qualifies optional/rest negative positions and every source/path union alternative', () => {
	type Input = {
		optional: readonly ['a', b?: 2, c?: true]
		rest: readonly ['a', 2, ...boolean[]]
		optionalRest: readonly ['a', b?: 2, ...boolean[]]
		suffix: readonly [...string[], 7, true]
		union: readonly [{ name: string }] | readonly [{ name: string }, { name: string }]
		paths: { a: { value: string }; b: { value: number } }
	}
	const checkedOnly = (
		b: BindingFactory<{ input: Input; steps: Record<never, never> }>,
		segment: 'a' | 'b',
		position: 0 | 1,
	) => {
		const optionalSecond = b.input(['optional', -2])
		const optionalThird = b.input(['optional', -3])
		const restSecond = b.input(['rest', -2])
		const restThird = b.input(['rest', -3])
		const optionalRest = b.input(['optionalRest', -1])
		const suffixLast = b.input(['suffix', -1])
		const suffixSecond = b.input(['suffix', -2])
		const union = b.input(['union', 0, 'name'])
		const paths = b.input(['paths', segment, 'value'])
		const positions = b.input(['optional', position])
		void [optionalSecond, optionalThird, restSecond, restThird, optionalRest, union, paths, positions]
		void [suffixLast, suffixSecond]
		expectTypeOf<ValueOf<typeof optionalSecond>>().toEqualTypeOf<'a' | 2>()
		expectTypeOf<ValueOf<typeof optionalThird>>().toEqualTypeOf<'a'>()
		expectTypeOf<ValueOf<typeof restSecond>>().toEqualTypeOf<'a' | 2 | boolean>()
		expectTypeOf<ValueOf<typeof restThird>>().toEqualTypeOf<'a' | 2 | boolean>()
		expectTypeOf<ValueOf<typeof optionalRest>>().toEqualTypeOf<'a' | 2 | boolean>()
		expectTypeOf<ValueOf<typeof suffixLast>>().toEqualTypeOf<true>()
		expectTypeOf<ValueOf<typeof suffixSecond>>().toEqualTypeOf<7>()
		expectTypeOf<ValueOf<typeof union>>().toEqualTypeOf<string>()
		expectTypeOf<ValueOf<typeof paths>>().toEqualTypeOf<string | number>()
		expectTypeOf<ValueOf<typeof positions>>().toEqualTypeOf<'a' | 2>()
		// @ts-expect-error one tuple variant lacks described index
		b.input(['union', 1, 'name'])
		// @ts-expect-error optional tuple has no possible fourth-from-end position
		b.input(['optional', -4])
		// @ts-expect-error path union includes an unsupported branch
		b.input(['paths', segment, 'value' as 'value' | 'missing'])
	}
	void checkedOnly
})

it('requires an actual path for explicit nonempty input and step selections', () => {
	const checkedOnly = (
		b: BindingFactory<{ input: { title: string }; steps: { prior: { output: { title: string } } } }>,
	) => {
		const whole = b.input()
		const empty = b.input<readonly []>()
		const selected = b.input<readonly ['title']>(['title'])
		const step = b.step<'prior', 'output', readonly ['title']>('prior', 'output', ['title'])
		void [whole, empty, selected, step]
		expectTypeOf<ValueOf<typeof whole>>().toEqualTypeOf<{ title: string }>()
		expectTypeOf<ValueOf<typeof empty>>().toEqualTypeOf<{ title: string }>()
		expectTypeOf<ValueOf<typeof selected>>().toEqualTypeOf<string>()
		expectTypeOf<ValueOf<typeof step>>().toEqualTypeOf<string>()
		const unionPath: readonly [] | readonly ['title'] = Math.random() > 0.5 ? [] : ['title']
		const unionInput = b.input<readonly [] | readonly ['title']>(unionPath)
		const unionStep = b.step<'prior', 'output', readonly [] | readonly ['title']>('prior', 'output', unionPath)
		expectTypeOf<ValueOf<typeof unionInput>>().toEqualTypeOf<{ title: string } | string>()
		expectTypeOf<ValueOf<typeof unionStep>>().toEqualTypeOf<{ title: string } | string>()
		void [unionInput, unionStep]
		// @ts-expect-error a possibly nonempty path cannot be omitted
		b.input<readonly [] | readonly ['title']>()
		// @ts-expect-error a possibly nonempty step path cannot be undefined
		b.step<'prior', 'output', readonly [] | readonly ['title']>('prior', 'output', undefined)
		const optional: readonly [title?: 'title'] = []
		// @ts-expect-error optional path tuples cannot establish an exact selected shape
		b.input(optional)
		// @ts-expect-error optional step path tuples cannot establish an exact selected shape
		b.step('prior', 'output', optional)
		// @ts-expect-error a nonempty input path must be supplied
		b.input<readonly ['title']>()
		// @ts-expect-error undefined cannot replace a nonempty input path
		b.input<readonly ['title']>(undefined)
		// @ts-expect-error a nonempty step path must be supplied
		b.step<'prior', 'output', readonly ['title']>('prior', 'output')
		// @ts-expect-error undefined cannot replace a nonempty step path
		b.step<'prior', 'output', readonly ['title']>('prior', 'output', undefined)
	}
	void checkedOnly
})

it('evaluates whole and explicitly supplied selector paths consistently with their inferred values', () => {
	const producer = Node.from({
		output: v.object({ title: v.string() }),
		run: () => ({ status: 'success', value: { title: 'Produced' } }),
	})
	Node.sequence({
		input: v.object({ title: v.string() }),
		output: v.string(),
		returns: (b) => {
			expect(b.input().getValue({ input: { title: 'Draft' }, steps: {} })).toEqual({ title: 'Draft' })
			expect(b.input<readonly []>(undefined).getValue({ input: { title: 'Draft' }, steps: {} })).toEqual({
				title: 'Draft',
			})
			const selected = b.input<readonly ['title']>(['title'])
			expect(selected.getValue({ input: { title: 'Draft' }, steps: {} })).toBe('Draft')
			return selected
		},
	})
		.step('prior', producer)
		.returns(v.string(), (b) => {
			const accumulator = { input: { title: 'Draft' }, steps: { prior: { output: { title: 'Produced' } } } }
			expect(b.step('prior', 'output').getValue(accumulator)).toEqual({ title: 'Produced' })
			const selected = b.step<'prior', 'output', readonly ['title']>('prior', 'output', ['title'])
			expect(selected.getValue(accumulator)).toBe('Produced')
			return selected
		})
})

it('omits unavailable input and rejects forged IDs, channels and path shapes during authoring', () => {
	const child = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'Done' }) })
	const absent = Node.sequence({
		output: v.string(),
		returns: (b) => {
			expect(Object.hasOwn(b, 'input')).toBe(false)
			return b.literal('Draft')
		},
	}).step('work', child)
	for (const [id, channel] of [
		['future', 'output'],
		['work', 'input'],
		['work', 'error'],
		[null, 'output'],
		['work', null],
	]) {
		expect(() =>
			absent.returns(
				v.string(),
				(b) =>
					Reflect.apply(b.step.bind(b), b, [id, channel]) as Binding<
						string,
						{ steps: { work: { output: string } } }
					>,
			),
		).toThrow(TypeError)
	}
	const declared = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.input() })
	for (const path of [null, {}, 'word', [0.5], [undefined], [true]]) {
		expect(() =>
			declared.returns(
				v.string(),
				(b) =>
					Reflect.apply(b.input.bind(b), b, [path]) as Binding<
						string,
						{ input: string; steps: Record<never, never> }
					>,
			),
		).toThrow(TypeError)
	}
	const checkedOnly = () => {
		absent.step('next', child).returns(v.string(), (b) => {
			const selected = b.step('work', 'output')
			expectTypeOf<ValueOf<typeof selected>>().toEqualTypeOf<string>()
			return selected
		})
		// @ts-expect-error explicit arbitrary value type is not an input path generic
		declared.returns(v.number(), (b) => b.input<number>())
	}
	void checkedOnly
})
