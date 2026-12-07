import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Binding, Node, type Invocation, type InvocationRecord, type JSONValue } from '@gorchestra/nodes'

import { nodeDefinition } from './node'

type Channels<N> =
	N extends Node<infer I, infer O, infer E, infer C, infer S>
		? { input: I; output: O; error: E; continuation: C; stages: S }
		: never

it('rejects mixed authored input generics while retaining exact input capabilities', () => {
	const declared = Node.from<string | null, boolean, string, null>({
		input: v.or([v.string(), v.null()]),
		output: v.boolean(),
		error: v.string(),
		continuation: v.null(),
		run: (_context, invocation) => {
			expectTypeOf(invocation.input).toEqualTypeOf<string | null>()
			return { status: 'success', value: true }
		},
	})
	const noInput = Node.from<undefined, boolean>({
		output: v.boolean(),
		run: (_context, invocation) => {
			expectTypeOf(invocation).toEqualTypeOf<Invocation<undefined>>()
			return { status: 'success', value: true }
		},
	})
	expectTypeOf<Channels<typeof declared>['input']>().toEqualTypeOf<string | null>()
	expectTypeOf<Channels<typeof declared>['error']>().toEqualTypeOf<string>()
	expectTypeOf<Channels<typeof declared>['continuation']>().toEqualTypeOf<null>()
	expectTypeOf<Channels<typeof noInput>['input']>().toEqualTypeOf<undefined>()
	expect(nodeDefinition(declared).input.schema).toEqual({ oneOf: [{ type: 'string' }, { type: 'null' }] })
	expect(nodeDefinition(noInput).input).toBeUndefined()
	const definition = {
		input: v.string(),
		output: v.boolean(),
		run: () => ({ status: 'success' as const, value: true }),
	}
	const reference = { type: 'reference' as const, module: 'work', export: 'Node', version: 'v1' }
	const checkedOnly = () => {
		// @ts-expect-error declared authored input cannot include undefined
		Node.from<string | undefined, boolean>(definition)
		// @ts-expect-error broad resolved capability is not an authored input generic
		Node.from<JSONValue | undefined, boolean>(definition)
		// @ts-expect-error mixed input is invalid even when the contract is omitted
		Node.from<string | undefined, boolean>({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
		// @ts-expect-error never is not the exact undefined no-input capability
		Node.from<never, boolean>({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
		// @ts-expect-error sequence declared input generics also exclude undefined
		Node.sequence<string | undefined, boolean, () => Binding<boolean>>({
			input: v.string(),
			output: v.boolean(),
			returns: () => Binding.literal(true),
		})
		Node.sequence<never, boolean, () => Binding<boolean>>({
			// @ts-expect-error never cannot declare an executable Sequence input
			input: v.define<never, never>(() => {
				throw new Error('not executed')
			}),
			output: v.boolean(),
			returns: () => Binding.literal(true),
		})
		const missing: InvocationRecord<typeof declared> = {
			id: 'I1',
			run: ['E1'],
			scope: [],
			turn: { type: 'start' },
			// @ts-expect-error a legal declared JSON union still requires input
			stage: { type: 'initial', node: reference },
		}
		const undefinedInput: InvocationRecord<typeof declared> = {
			...missing,
			// @ts-expect-error a legal declared JSON union forbids undefined input
			stage: { type: 'initial', node: reference, input: undefined },
		}
		void undefinedInput
	}
	expectTypeOf(checkedOnly).toBeFunction()
})

it('constructs no-input Nodes and Sequences without a placeholder contract', () => {
	let calls = 0
	const child = Node.from({
		output: v.boolean(),
		run: (_context, invocation) => {
			calls += 1
			expectTypeOf(invocation).toEqualTypeOf<Invocation<undefined>>()
			return { status: 'success', value: true }
		},
	})
	const base = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(true) })
	const appended = base.step('work', child)
	const replaced = appended.returns(v.string(), (b) => b.literal('done'))
	const nested = replaced.step('nested', base)
	expectTypeOf<Channels<typeof child>['input']>().toEqualTypeOf<undefined>()
	expectTypeOf<Channels<typeof nested>['input']>().toEqualTypeOf<undefined>()
	expectTypeOf<Channels<typeof nested>['output']>().toEqualTypeOf<string>()
	expectTypeOf<Channels<typeof nested>['stages']['initialOutput']>().toEqualTypeOf<undefined>()
	expectTypeOf<Channels<typeof nested>['stages']['steps']['work']>().toEqualTypeOf<{
		output: boolean
	}>()
	expect(nodeDefinition(child).input).toBeUndefined()
	expect(nodeDefinition(base).input).toBeUndefined()
	expect(nodeDefinition(nested).input).toBeUndefined()
	expect(nodeDefinition(base).steps).toEqual([])
	expect(nodeDefinition(appended).steps).toEqual([{ id: 'work', node: child }])
	expect(nodeDefinition(nested).steps[1]).toEqual({ id: 'nested', node: base })
	expect(nodeDefinition(nested).publicOutput.schema).toEqual({ type: 'string' })
	expect(calls).toBe(0)
})

it('keeps declared input, output and independent continuation capabilities precise', () => {
	const child = Node.from({
		output: v.boolean(),
		error: v.string(),
		continuation: v.null(),
		run: (_context, invocation) => {
			expectTypeOf(invocation).toEqualTypeOf<Invocation<undefined, null>>()
			if (invocation.type === 'resume') {
				expectTypeOf(invocation.continuation).toEqualTypeOf<null>()
				return { status: 'success', value: true }
			}
			return { status: 'wait', duration: 1, continuation: null }
		},
	})
	const callsChildren = Node.from({
		output: v.boolean(),
		continuation: v.null(),
		run: () => ({ status: 'callChildren', children: [], continuation: null }),
	})
	const declared = Node.sequence({
		input: v.object({ title: v.string() }),
		output: v.boolean(),
		returns: () => Binding.literal(true),
	})
	const appended = declared.step('work', child).step('children', callsChildren)
	const noInputSequence = Node.sequence({ output: v.boolean(), returns: () => Binding.literal(true) }).step(
		'work',
		child,
	)
	const nested = appended.returns(v.string(), (b) => b.literal('done')).step('nested', noInputSequence)
	const explicit = Node.from<undefined, boolean, string, null>({
		output: v.boolean(),
		error: v.string(),
		continuation: v.null(),
		run: () => ({ status: 'error', error: 'expected' }),
	})
	expect(nodeDefinition(explicit).input).toBeUndefined()
	expectTypeOf<Channels<typeof appended>['input']>().toEqualTypeOf<{ title: string }>()
	expectTypeOf<Channels<typeof appended>['error']>().toEqualTypeOf<string>()
	expectTypeOf<Channels<typeof appended>['continuation']>().toEqualTypeOf<never>()
	expectTypeOf<Channels<typeof child>['continuation']>().toEqualTypeOf<null>()
	expectTypeOf<Channels<typeof nested>['input']>().toEqualTypeOf<{ title: string }>()
	expectTypeOf<Channels<typeof nested>['output']>().toEqualTypeOf<string>()
	expectTypeOf<Channels<typeof nested>['error']>().toEqualTypeOf<string>()
	expectTypeOf<Channels<typeof nested>['continuation']>().toEqualTypeOf<never>()
	expectTypeOf<Channels<typeof nested>['stages']['steps']['nested']>().toEqualTypeOf<{
		output: boolean
	}>()
	expect(nodeDefinition(nested).steps[2]?.node).toBe(noInputSequence)
	expect(nodeDefinition(appended).input).toBe(nodeDefinition(declared).input)
	const checkedOnly = () => {
		// @ts-expect-error the declaration-preserved type marker is not public
		void nested.nodeType
		// @ts-expect-error different input capabilities remain distinct Node types
		const incompatible: typeof child = declared
		void incompatible
		// @ts-expect-error structural values cannot forge the protected Node type marker
		const forged: typeof child = {}
		void forged
		Node.from({
			output: v.boolean(),
			run: (_ctx, invocation) => {
				// @ts-expect-error no-input start callback has no input field
				void invocation.input
				return { status: 'success', value: true }
			},
		})
		Node.from({
			output: v.boolean(),
			continuation: v.null(),
			run: (_ctx, invocation) => {
				if (invocation.type === 'resume') {
					// @ts-expect-error no-input resume callback has no input field
					void invocation.input
				}
				return { status: 'success', value: true }
			},
		})
		Node.from<undefined, boolean>({
			// @ts-expect-error explicit no-input cannot supply an input contract
			input: v.string(),
			output: v.boolean(),
			run: () => ({ status: 'success', value: true }),
		})
		// @ts-expect-error supplied undefined input contract is forbidden
		Node.from({ input: undefined, output: v.boolean(), run: () => ({ status: 'success', value: true }) })
		// @ts-expect-error contract payload cannot include undefined
		Node.sequence({ input: v.undefined(), output: v.boolean(), returns: (b) => b.literal(true) })
		// @ts-expect-error no-input child forbids a Binding
		declared.step('extra', child, Binding.literal(null))
		// @ts-expect-error no-input child forbids even explicit undefined
		declared.step('extra', child, undefined)
		// @ts-expect-error no-input child forbids null argument
		declared.step('extra', child, null)
		// @ts-expect-error input-present nested Sequence requires a Binding
		declared.step('nested', declared)
		// @ts-expect-error child input cannot widen to an incompatible Binding
		declared.step('nested', declared, (b) => b.literal('wrong'))
		// @ts-expect-error required Binding is not explicit undefined
		declared.step('nested', declared, undefined)
		// @ts-expect-error omitted input cannot let callback widen public output
		Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: 'wrong' }) })
		// @ts-expect-error omitted input cannot grant an absent error contract
		Node.from<undefined, boolean, string>({ output: v.boolean(), run: () => ({ status: 'error', error: 'wrong' }) })
		// @ts-expect-error omitted input cannot grant an absent continuation contract
		Node.from<undefined, boolean, never, null>({
			output: v.boolean(),
			run: () => ({ status: 'wait', duration: 1, continuation: null }),
		})
	}
	expectTypeOf(checkedOnly).toBeFunction()
})

it('enforces actual step argument presence without evaluating contracts or callbacks', () => {
	let transformations = 0
	const contract = v.string().pipe((value) => {
		transformations += 1
		return value
	})
	const noInput = Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const input = Node.from({ input: contract, output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const base = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(true) })
	const append = (child: unknown, args: unknown[]): unknown =>
		Reflect.apply(base.step.bind(base), base, ['work', child, ...args])
	expect(append(noInput, [])).toBeInstanceOf(Node)
	expect(append(input, [() => Binding.literal('value')])).toBeInstanceOf(Node)
	for (const value of [undefined, null, {}, Binding.literal('value'), () => Binding.literal('value')])
		expect(() => append(noInput, [value])).toThrow(TypeError)
	for (const args of [
		[],
		[undefined],
		[null],
		[{ bind: 'literal', value: 'value' }],
		[Binding.literal('value'), undefined],
	])
		expect(() => append(input, args)).toThrow(TypeError)
	const from = (definition: unknown): unknown => Reflect.apply(Node.from, Node, [definition])
	const sequence = (definition: unknown): unknown => Reflect.apply(Node.sequence, Node, [definition])
	for (const value of [undefined, null, {}, false]) {
		expect(() =>
			from({ input: value, output: v.boolean(), run: () => ({ status: 'success', value: true }) }),
		).toThrow(TypeError)
		expect(() => sequence({ input: value, output: v.boolean(), returns: () => Binding.literal(true) })).toThrow(
			TypeError,
		)
	}
	expect(() => sequence({ output: v.boolean(), returns: () => Binding.literal(true), run: undefined })).toThrow(
		TypeError,
	)
	expect(transformations).toBe(0)
})

it('types known initial records by input capability without changing runtime admission', () => {
	const absent = Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const present = Node.from({
		input: v.string(),
		output: v.boolean(),
		run: () => ({ status: 'success', value: true }),
	})
	const reference = { type: 'reference' as const, module: 'work', export: 'Node', version: 'v1' }
	expect(absent).toBeInstanceOf(Node)
	expect(present).toBeInstanceOf(Node)
	const noInput: InvocationRecord<typeof absent> = {
		id: 'I1',
		run: ['E1'],
		scope: [],
		stage: { type: 'initial', node: reference },
		turn: { type: 'start' },
	}
	const withInput: InvocationRecord<typeof present> = {
		id: 'I1',
		run: ['E1'],
		scope: [],
		stage: { type: 'initial', node: reference, input: 'value' },
		turn: { type: 'start' },
	}
	expect(noInput.stage).not.toHaveProperty('input')
	expect(withInput.stage.input).toBe('value')
	const checkedOnly = () => {
		const forbidden: InvocationRecord<typeof absent> = {
			...noInput,
			// @ts-expect-error no-input initial record forbids explicit undefined
			stage: { type: 'initial', node: reference, input: undefined },
		}
		const missing: InvocationRecord<typeof present> = {
			...withInput,
			// @ts-expect-error declared input is required on known initial record
			stage: { type: 'initial', node: reference },
		}
		const wrong: InvocationRecord<typeof present> = {
			...withInput,
			// @ts-expect-error required initial input excludes undefined
			stage: { type: 'initial', node: reference, input: undefined },
		}
		const nullInput: InvocationRecord<typeof absent> = {
			...noInput,
			// @ts-expect-error no-input initial record forbids explicit null
			stage: { type: 'initial', node: reference, input: null },
		}
		void nullInput
		void forbidden
		void missing
		void wrong
	}
	expectTypeOf(checkedOnly).toBeFunction()
})
