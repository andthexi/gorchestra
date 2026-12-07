import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Binding, Node, type DeepReadonly } from '@gorchestra/nodes'

it('constructs synchronous custom and reusable literal factories without evaluating Bindings', () => {
	let factories = 0
	let evaluations = 0
	class Custom extends Binding<string, { input: string }> {
		override getValue(accumulator: DeepReadonly<{ input: string }>): string {
			evaluations += 1
			return accumulator.input
		}
	}
	const custom = new Custom()
	const literal = Binding.literal('Draft')
	const child = Node.from({ input: v.string(), output: v.string(), run: () => ({ status: 'success', value: '' }) })
	const base = Node.sequence({
		input: v.string(),
		output: v.string(),
		returns: (factory) => {
			factories += 1
			expect(Object.keys(factory)).toEqual(['literal', 'object', 'array', 'input', 'step'])
			return literal
		},
	})
	const appended = base.step('work', child, () => {
		factories += 1
		return custom
	})
	const returned = appended.returns(v.string(), () => {
		factories += 1
		return custom
	})
	expect(returned).toBeInstanceOf(Node)
	expect(factories).toBe(3)
	expect(evaluations).toBe(0)
	const noInput = Node.sequence({ output: v.string(), returns: () => literal })
	expect(noInput.returns(v.string(), () => literal)).toBeInstanceOf(Node)
	expect(base).not.toBe(appended)
	expect(appended).not.toBe(returned)
})

it('rejects malformed factory results and propagates factory exceptions at every authoring boundary', () => {
	const child = Node.from({ input: v.string(), output: v.string(), run: () => ({ status: 'success', value: '' }) })
	const base = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('Draft') })
	const boundaries = [
		(factory: unknown): unknown =>
			Reflect.apply(Node.sequence, undefined, [{ input: v.string(), output: v.string(), returns: factory }]),
		(factory: unknown): unknown => Reflect.apply(base.step.bind(base), base, ['work', child, factory]),
		(factory: unknown): unknown => Reflect.apply(base.returns.bind(base), base, [v.string(), factory]),
	]
	for (const boundary of boundaries) {
		for (const factory of [null, undefined, Binding.literal('Draft')])
			expect(() => boundary(factory)).toThrow(TypeError)
		const values: readonly unknown[] = [
			null,
			undefined,
			'Draft',
			{ bind: 'literal', value: 'Draft' },
			Object.create(Binding.prototype),
			Promise.resolve(Binding.literal('Draft')),
			{ then: () => Binding.literal('Draft') },
		]
		for (const value of values) expect(() => boundary(() => value)).toThrow(TypeError)
		const error = new Error('definition-time exception')
		expect(() =>
			boundary(() => {
				throw error
			}),
		).toThrow(error)
	}
	expect(base.step('work', child, (b) => b.literal('Draft'))).toBeInstanceOf(Node)
})

it('checks custom accumulator requirements independently of receiving contracts', () => {
	class InputBinding extends Binding<string, { input: string }> {
		override getValue(accumulator: DeepReadonly<{ input: string }>): string {
			return accumulator.input
		}
	}
	class PriorBinding extends Binding<string, { steps: { work: { output: string } } }> {
		override getValue(accumulator: DeepReadonly<{ steps: { work: { output: string } } }>): string {
			return accumulator.steps.work.output
		}
	}
	const input = new InputBinding()
	const prior = new PriorBinding()
	const child = Node.from({ output: v.string(), run: () => ({ status: 'success', value: '' }) })
	const declared = Node.sequence({ input: v.string(), output: v.string(), returns: () => input })
	const absent = Node.sequence({ output: v.string(), returns: (b) => b.literal('Draft') })
	expect(absent.step('work', child).returns(v.string(), () => prior)).toBeInstanceOf(Node)
	const checkedOnly = () => {
		// @ts-expect-error custom input is unavailable in no-input definitions
		Node.sequence({ output: v.string(), returns: () => input })
		// @ts-expect-error prior step is unavailable at the initial return
		Node.sequence({ output: v.string(), returns: () => prior })
		// @ts-expect-error absent input cannot acquire a required accumulator through method bivariance
		const incompatible: Binding<string, { steps: Record<never, never> }> = input
		void incompatible
		// @ts-expect-error appended work cannot be used before it is declared
		absent.returns(v.string(), () => prior)
		// @ts-expect-error direct Bindings are not initial factories
		Node.sequence({ output: v.string(), returns: Binding.literal('Draft') })
		// @ts-expect-error direct Bindings are not replacement factories
		declared.returns(v.string(), Binding.literal('Draft'))
		// @ts-expect-error async factory cannot supply a Binding
		declared.returns(v.string(), async () => await Promise.resolve(Binding.literal('Draft')))
		// @ts-expect-error whole undefined is not a receiving value
		declared.returns(v.string(), () => new UndefinedBinding())
		class AsyncBinding extends Binding<string> {
			// @ts-expect-error async evaluator cannot implement synchronous Binding
			override async getValue(): Promise<string> {
				return await Promise.resolve('Draft')
			}
		}
		void AsyncBinding
		absent.returns(v.string(), (b) => {
			// @ts-expect-error no-input factory has no input method
			void b.input
			return b.literal('Draft')
		})
	}
	class UndefinedBinding extends Binding<undefined> {
		override getValue(): undefined {
			return undefined
		}
	}
	expectTypeOf(checkedOnly).toBeFunction()
})
