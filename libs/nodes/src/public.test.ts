import { v } from 'valleyed'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
	Binding,
	Node,
	type JSONValue,
	type NodeContract,
	type NodeAST,
	type InvocationRecord,
	type ProcessedCallChildrenOutcome,
	type RunContext,
	type InvocationInstruction,
} from '@gorchestra/nodes'

type NodeChannels<N> =
	N extends Node<infer I, infer O, infer E, infer C, infer S>
		? { input: I; output: O; error: E; continuation: C; stages: S }
		: never

type InstructionOf<B> = B extends Binding<infer I, unknown> ? I : never
type ValueOf<B> = B extends Binding<unknown, infer V> ? V : never

describe('@gorchestra/nodes entry', () => {
	it('constructs a reusable definition from independent typed contracts', () => {
		const node = Node.from({
			input: v.object({ document: v.string() }),
			output: v.boolean(),
			error: v.object({ message: v.string() }),
			continuation: v.null(),
			run: (_context, invocation) => {
				expectTypeOf(invocation.input).toEqualTypeOf<{ document: string }>()
				if (invocation.type === 'resume') {
					expectTypeOf(invocation.continuation).toEqualTypeOf<null>()
				}
				return { status: 'success', value: invocation.input.document.length > 0 }
			},
		})
		expectTypeOf(node).toEqualTypeOf<Node<{ document: string }, boolean, { message: string }, null>>()
		expect(node).toBeInstanceOf(Node)
		const contract: NodeContract<{ title: string }> = v.object({ title: v.string() })
		expectTypeOf(contract).toEqualTypeOf<NodeContract<{ title: string }>>()
		expectTypeOf<{ title: string }>().toExtend<JSONValue>()
	})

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

	it('checks rejected combinations without executing invalid authoring examples', () => {
		const typeCheckedOnly = () => {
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
			// @ts-expect-error undefined is not a Node contract payload
			const invalidContract: NodeContract<undefined> = v.undefined()
			void [invalidReceiving, invalidContract]
			// @ts-expect-error a transforming Pipe is not a same-type Node contract
			const transformedContract: NodeContract<string> = v.string().pipe((value) => value.length)
			void transformedContract
			// @ts-expect-error explicit error typing cannot grant an absent error contract
			Node.from<string, string, string>({
				input: v.string(),
				output: v.string(),
				run: () => ({ status: 'error', error: 'missing contract' }),
			})
			// @ts-expect-error explicit continuation typing cannot grant an absent continuation contract
			Node.from<string, string, never, null>({
				input: v.string(),
				output: v.string(),
				run: () => ({ status: 'wait', duration: 10, continuation: null }),
			})
			Node.from({
				input: v.string(),
				output: v.string(),
				// @ts-expect-error the output contract cannot be widened by run
				run: () => ({ status: 'success', value: true }),
			})
			Node.from({
				input: v.string(),
				output: v.string(),
				// @ts-expect-error error outcomes require an error contract
				run: () => ({ status: 'error', error: 'not declared' }),
			})
			Node.from({
				input: v.string(),
				output: v.string(),
				// @ts-expect-error suspension requires a continuation contract
				run: () => ({ status: 'wait', duration: 10, continuation: null }),
			})
			Node.from({
				input: v.string(),
				output: v.string(),
				error: v.string(),
				// @ts-expect-error the error contract cannot be widened by run
				run: () => ({ status: 'error', error: true }),
			})
			Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				// @ts-expect-error the continuation contract cannot be widened by run
				run: () => ({ status: 'wait', duration: 10, continuation: 'wrong' }),
			})
			Node.from({
				input: v.string(),
				output: v.string(),
				run: (_context, invocation) => {
					// @ts-expect-error without continuation capability invocation can only start
					expectTypeOf(invocation.continuation).toBeNever()
					return { status: 'success', value: invocation.input }
				},
			})
		}
		expectTypeOf(typeCheckedOnly).toBeFunction()
	})

	it('supports synchronous and asynchronous declared outcome capabilities', () => {
		const errorNode = Node.from({
			input: v.string(),
			output: v.boolean(),
			error: v.object({ message: v.string() }),
			run: () => Promise.resolve({ status: 'error', error: { message: 'expected' } }),
		})
		const waitNode = Node.from({
			input: v.string(),
			output: v.boolean(),
			continuation: v.null(),
			run: () => ({ status: 'wait', duration: 10, continuation: null }),
		})
		expectTypeOf(errorNode).toEqualTypeOf<Node<string, boolean, { message: string }>>()
		expectTypeOf(waitNode).toEqualTypeOf<Node<string, boolean, never, null>>()
	})

	it('keeps receiving contracts and original/public stage channels precise', () => {
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_ctx, invocation) => ({ status: 'success', value: invocation.input }),
		})
		const child = Node.from({
			input: v.object({ title: v.string() }),
			output: v.boolean(),
			error: v.object({ reason: v.string() }),
			continuation: v.null(),
			run: () => ({ status: 'success', value: true }),
		})
		const composed = initial
			.returns(v.number(), Binding.literal(1))
			.step('review', child, Binding.literal({ title: 'Draft' }))
		expect(composed).toBeInstanceOf(Node)
		type Channels = NodeChannels<typeof composed>
		expectTypeOf<Channels['input']>().toEqualTypeOf<string>()
		expectTypeOf<Channels['output']>().toEqualTypeOf<number>()
		expectTypeOf<Channels['error']>().toEqualTypeOf<{ reason: string }>()
		expectTypeOf<Channels['continuation']>().toBeNever()
		expectTypeOf<Channels['stages']['initialOutput']>().toEqualTypeOf<string>()
		expectTypeOf<Channels['stages']['initialError']>().toBeNever()
		expectTypeOf<keyof Channels['stages']['steps']>().toEqualTypeOf<'review'>()
		expectTypeOf<Channels['stages']['steps']['review']>().toEqualTypeOf<{
			input: { title: string }
			output: boolean
		}>()
		expectTypeOf<Channels['stages']['preparation']>().toEqualTypeOf<string | { title: string } | undefined>()
		expectTypeOf<Extract<Channels['stages']['outcome'], { status: 'success' }>['value']>().toEqualTypeOf<
			string | number | boolean
		>()
		const checkedOnly = () => {
			// @ts-expect-error child input cannot widen to the Binding value
			initial.step('review', child, Binding.literal({ title: false }))
			// @ts-expect-error return contract cannot widen to the Binding value
			initial.returns(v.boolean(), Binding.literal('wrong'))
			// @ts-expect-error callbacks are not Bindings
			initial.step('review', child, () => ({ title: 'Draft' }))
			// @ts-expect-error Bindings are required
			initial.step('review', child)
			// @ts-expect-error non-Nodes do not grant input inference
			initial.step('review', {}, Binding.literal({ title: 'Draft' }))
			// @ts-expect-error return requires actual contract
			initial.returns({ type: 'string' }, Binding.literal('Draft'))
			const invalid: NodeAST = {
				type: 'sequence',
				// @ts-expect-error typed schema data cannot include executable functions
				output: { custom: () => true },
				returns: { bind: 'literal', value: true },
			}
			void invalid
		}
		const replaced = composed.returns(v.null(), Binding.literal(null))
		expect(replaced).toBeInstanceOf(Node)
		expectTypeOf<
			Extract<NodeChannels<typeof replaced>['stages']['outcome'], { status: 'success' }>['value']
		>().toEqualTypeOf<string | boolean | null>()
		expectTypeOf<NodeChannels<typeof replaced>['output']>().toEqualTypeOf<null>()
		const nested = initial.step('nested', replaced, Binding.literal('Draft'))
		expect(nested).toBeInstanceOf(Node)
		expectTypeOf<NodeChannels<typeof nested>['stages']['steps']['nested']>().toEqualTypeOf<{
			input: string
			output: null
		}>()
		expectTypeOf(checkedOnly).toBeFunction()
	})

	it('preserves typed initial raw input and readonly receiving literals through composition', () => {
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => ({ status: 'success', value: invocation.input }),
		})
		const child = Node.from({
			input: v.object({ title: v.string(), flags: v.array(v.boolean()) }),
			output: v.boolean(),
			run: () => ({ status: 'success', value: true }),
		})
		const pipeline = initial
			.step('readonly', child, Binding.literal({ title: 'Draft', flags: [true, false] } as const))
			.returns(v.object({ title: v.string() }), Binding.literal({ title: 'Done' } as const))
		expect(pipeline).toBeInstanceOf(Node)
		type Initial = Extract<InvocationRecord<typeof pipeline>, { stage: { type: 'initial'; node: unknown } }>
		expectTypeOf<Initial['stage']['input']>().toEqualTypeOf<string | undefined>()
		const checkedOnly = () => {
			const invalid: Initial = {
				id: 'I1',
				run: ['E1'],
				scope: [],
				turn: { type: 'start' },
				stage: {
					type: 'initial',
					node: { type: 'reference', module: 'm', export: 'N', version: 'v1' },
					// @ts-expect-error typed initial input cannot contradict its own Node contract
					input: false,
				},
			}
			void invalid
		}
		expectTypeOf(checkedOnly).toBeFunction()
	})

	it('constructs from the package entry without invoking authored code', () => {
		let executions = 0
		const node = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: () => {
				executions += 1
				return { status: 'success', value: true }
			},
			unrelated: 'accepted',
		})
		expect(node).toBeInstanceOf(Node)
		expect(executions).toBe(0)
	})
})

function publicTypes() {
	const node = Node.from({
		input: v.string(),
		output: v.boolean(),
		continuation: v.null(),
		run: () => ({
			status: 'callChildren',
			children: [
				{ id: 'child', node: { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const },
			],
			continuation: null,
		}),
	})
	expectTypeOf<
		Extract<NonNullable<InvocationRecord<typeof node>['processed']>['outcome'], { status: 'callChildren' }>
	>().toEqualTypeOf<ProcessedCallChildrenOutcome<null>>()
	const raw: Extract<NonNullable<InvocationRecord<typeof node>['returned']>['outcome'], { status: 'callChildren' }> =
		{
			status: 'callChildren',
			children: [
				{ id: 'c', node: { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const },
			],
			continuation: null,
		}
	void node
	void raw
	const runtime = null as unknown as RunContext
	// @ts-expect-error fixed limits cannot be replaced
	runtime.limits = { maxChildrenPerCall: 10, maxPayloadBytes: 1_048_576 }
	// @ts-expect-error admission cannot resume
	const invalid: InvocationInstruction = {
		execution: {
			type: 'admit',
			node: { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const,
		},
		run: ['E1'],
		scope: [],
		stage: { type: 'initial' },
		turn: { type: 'resume', from: 'I1' },
	}
	void invalid
	const wrongRaw: typeof raw = {
		status: 'callChildren',
		children: [
			{
				id: 'c',
				node: { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const,
				// @ts-expect-error child raw request cannot carry processed run
				run: ['E1', 'c'],
			},
		],
		continuation: null,
	}
	void wrongRaw
	const wrongContinuation: typeof raw = {
		status: 'callChildren',
		children: [{ id: 'c', node: { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const }],
		// @ts-expect-error continuation comes from the declared null contract
		continuation: 'wrong',
	}
	void wrongContinuation
	const wrongAdvance: InvocationInstruction = {
		// @ts-expect-error advance does not carry an admission definition
		execution: {
			type: 'advance',
			node: { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const,
		},
		run: ['E1'],
		scope: [],
		stage: { type: 'step', stepId: 'step', previous: 'I1' },
		turn: { type: 'start' },
	}
	void wrongAdvance
	const missingDefinition: InvocationInstruction = {
		// @ts-expect-error admission definition is mandatory
		execution: { type: 'admit' },
		run: ['E1'],
		scope: [],
		stage: { type: 'initial' },
		turn: { type: 'start' },
	}
	void missingDefinition
	const wrongStage: InvocationInstruction = {
		execution: {
			type: 'admit',
			node: { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const,
		},
		run: ['E1'],
		scope: [],
		// @ts-expect-error admission initial stage cannot claim a predecessor
		stage: { type: 'initial', previous: 'I1' },
		turn: { type: 'start' },
	}
	void wrongStage
}
void publicTypes

function knownInvocationAddresses(widenedId: string, unionId: 'first' | 'second', chooseComposed: boolean) {
	const plain = Node.from({
		input: v.string(),
		output: v.string(),
		run: () => ({ status: 'success', value: 'plain' }),
	})
	const waiting = Node.from({
		input: v.string(),
		output: v.string(),
		continuation: v.null(),
		run: () => ({ status: 'wait', duration: 1, continuation: null }),
	})
	const chain = plain
		.step('no-continuation', plain, Binding.literal('plain'))
		.step('waiting', waiting, Binding.literal('wait'))
	const nestedWaiting = waiting
		.step('inner-wait', waiting, Binding.literal('wait'))
		.step('inner-plain', plain, Binding.literal('plain'))
	const nestedPlain = plain.step('inner-wait', waiting, Binding.literal('wait'))
	const nested = chain
		.step('waiting-chain', nestedWaiting, Binding.literal('wait'))
		.step('plain-chain', nestedPlain, Binding.literal('plain'))
	const deep = plain.step('outer', nested, Binding.literal('plain'))
	const explicit = waiting.returns(v.boolean(), Binding.literal(true))
	const replaced = nestedWaiting.returns(v.number(), Binding.literal(1)).returns(v.boolean(), Binding.literal(true))
	const appended = explicit.step('after', plain, Binding.literal('plain'))
	const widened = plain.step(widenedId, waiting, Binding.literal('wait'))
	const union = plain.step(unionId, waiting, Binding.literal('wait'))
	const widenedNested = plain.step(widenedId, nestedWaiting, Binding.literal('wait'))
	const unionNested = plain.step(unionId, nestedWaiting, Binding.literal('wait'))
	const variant = chooseComposed
		? plain.step('variant', nestedPlain, Binding.literal('wait'))
		: plain.step('variant', waiting, Binding.literal('wait'))
	const start = { id: 'S1', run: ['E1'], turn: { type: 'start' } } as const
	const resume = { id: 'R1', run: ['E1'], turn: { type: 'resume', from: 'S1' } } as const
	const reference = { type: 'reference', module: 'nodes', export: 'Node', version: 'v1' } as const
	const positives: readonly InvocationRecord<typeof nested>[] = [
		{ ...start, scope: [], stage: { type: 'initial', node: reference, input: 'input' } },
		{ ...start, scope: [], stage: { type: 'initial', node: reference } },
		{ ...start, scope: [], stage: { type: 'step', stepId: 'no-continuation', previous: 'I1' } },
		{ ...resume, scope: [], stage: { type: 'step', stepId: 'waiting', previous: 'I1' } },
		{ ...start, scope: ['waiting-chain'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['waiting-chain'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['waiting-chain'], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
		{ ...start, scope: ['waiting-chain'], stage: { type: 'step', stepId: 'inner-plain', previous: 'I1' } },
		{ ...start, scope: ['plain-chain'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['plain-chain'], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
		{ ...start, scope: ['waiting-chain'], stage: { type: 'final', previous: 'I1' } },
		{ ...start, scope: [], stage: { type: 'final', previous: 'I1' } },
	]
	const deepPositives: readonly InvocationRecord<typeof deep>[] = [
		{ ...start, scope: ['outer'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['outer'], stage: { type: 'step', stepId: 'waiting', previous: 'I1' } },
		{ ...resume, scope: ['outer', 'waiting-chain'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['outer', 'waiting-chain'], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
		{ ...start, scope: ['outer', 'waiting-chain'], stage: { type: 'final', previous: 'I1' } },
	]
	const initialWaiting: InvocationRecord<typeof waiting> = { ...resume, scope: [], stage: { type: 'initial' } }
	const explicitFinal: InvocationRecord<typeof explicit> = {
		...start,
		scope: [],
		stage: { type: 'final', previous: 'I1' },
	}
	const appendedFinal: InvocationRecord<typeof appended> = {
		...start,
		scope: [],
		stage: { type: 'final', previous: 'I1' },
	}
	const replacedFinal: InvocationRecord<typeof replaced> = {
		...start,
		scope: [],
		stage: { type: 'final', previous: 'I1' },
	}
	const broadStep: InvocationRecord<typeof widened> = {
		...resume,
		scope: [],
		stage: { type: 'step', stepId: widenedId, previous: 'I1' },
	}
	const unionPaths: readonly InvocationRecord<typeof union>[] = [
		{ ...resume, scope: [], stage: { type: 'step', stepId: 'first', previous: 'I1' } },
		{ ...resume, scope: [], stage: { type: 'step', stepId: 'second', previous: 'I1' } },
	]
	const restored: readonly InvocationRecord[] = [
		{ ...start, scope: [], stage: { type: 'initial', node: reference } },
		{ ...resume, scope: ['unknown', 'nested'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['unknown'], stage: { type: 'step', stepId: 'unknown', previous: 'I1' } },
		{ ...start, scope: ['unknown'], stage: { type: 'final', previous: 'I1' } },
	]
	// @ts-expect-error a waiting sibling cannot grant continuation to this step
	const incapableSibling: InvocationRecord<typeof chain> = {
		...resume,
		scope: [],
		stage: { type: 'step', stepId: 'no-continuation', previous: 'I1' },
	}
	const missingStandalone: InvocationRecord<typeof plain> = {
		...start,
		scope: [],
		// @ts-expect-error standalone definitions have no steps
		stage: { type: 'step', stepId: 'missing', previous: 'I1' },
	}
	const missingChain: InvocationRecord<typeof chain> = {
		...start,
		scope: [],
		// @ts-expect-error a known chain has only its authored step IDs
		stage: { type: 'step', stepId: 'missing', previous: 'I1' },
	}
	const standaloneNested: InvocationRecord<typeof waiting> = {
		...resume,
		scope: [],
		// @ts-expect-error standalone continuation does not grant a nested entry
		stage: { type: 'nested', previous: 'I1' },
	}
	const fakeScope: InvocationRecord<typeof nested> = {
		...start,
		// @ts-expect-error only actual composed children establish nested scopes
		scope: ['missing'],
		stage: { type: 'nested', previous: 'I1' },
	}
	const ordinaryNested: InvocationRecord<typeof chain> = {
		...start,
		// @ts-expect-error an ordinary child is a step, not a nested scope
		scope: ['waiting'],
		// @ts-expect-error a chain with only ordinary children has no nested entry
		stage: { type: 'nested', previous: 'I1' },
	}
	const ordinaryComposed: InvocationRecord<typeof nested> = {
		...start,
		scope: [],
		// @ts-expect-error a composed child is entered through its nested scope
		stage: { type: 'step', stepId: 'waiting-chain', previous: 'I1' },
	}
	const standaloneFinal: InvocationRecord<typeof plain> = {
		...start,
		scope: [],
		// @ts-expect-error standalone definitions have no finalizer
		stage: { type: 'final', previous: 'I1' },
	}
	// @ts-expect-error finalizers never resume
	const finalResume: InvocationRecord<typeof explicit> = {
		...resume,
		scope: [],
		stage: { type: 'final', previous: 'I1' },
	}
	const initialResume: InvocationRecord<typeof chain> = {
		...resume,
		scope: [],
		// @ts-expect-error initial continuation comes only from the original definition
		stage: { type: 'initial' },
	}
	// @ts-expect-error an inner waiting step cannot grant its enclosing entry continuation
	const incapableEntry: InvocationRecord<typeof nested> = {
		...resume,
		scope: ['plain-chain'],
		stage: { type: 'nested', previous: 'I1' },
	}
	// @ts-expect-error nested siblings keep independent continuation capabilities
	const incapableInner: InvocationRecord<typeof nested> = {
		...resume,
		scope: ['waiting-chain'],
		stage: { type: 'step', stepId: 'inner-plain', previous: 'I1' },
	}
	// @ts-expect-error root step IDs do not belong to an inner scope
	const wrongNestedStep: InvocationRecord<typeof nested> = {
		...start,
		scope: ['waiting-chain'],
		stage: { type: 'step', stepId: 'waiting', previous: 'I1' },
	}
	const wrongDeepScope: InvocationRecord<typeof deep> = {
		...resume,
		// @ts-expect-error deep scopes preserve every composed ancestor
		scope: ['waiting-chain'],
		stage: { type: 'nested', previous: 'I1' },
	}
	// @ts-expect-error nested descendants cannot use an ancestor's step ID
	const wrongDeepStep: InvocationRecord<typeof deep> = {
		...resume,
		scope: ['outer', 'waiting-chain'],
		stage: { type: 'step', stepId: 'waiting', previous: 'I1' },
	}
	const widenedNestedPaths: readonly InvocationRecord<typeof widenedNested>[] = [
		{ ...resume, scope: [widenedId], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: [widenedId], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
	]
	const unionNestedPaths: readonly InvocationRecord<typeof unionNested>[] = [
		{ ...resume, scope: ['first'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['second'], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
	]
	const variantPaths: readonly InvocationRecord<typeof variant>[] = [
		{ ...resume, scope: [], stage: { type: 'step', stepId: 'variant', previous: 'I1' } },
		{ ...start, scope: ['variant'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['variant'], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
	]
	// @ts-expect-error union child variants cannot grant continuation to the incapable nested entry
	const variantEntryResume: InvocationRecord<typeof variant> = {
		...resume,
		scope: ['variant'],
		stage: { type: 'nested', previous: 'I1' },
	}
	const missingUnionId: InvocationRecord<typeof union> = {
		...start,
		scope: [],
		// @ts-expect-error a union of known IDs does not admit unrelated IDs
		stage: { type: 'step', stepId: 'missing', previous: 'I1' },
	}
	const wrongWidenedInner: InvocationRecord<typeof widenedNested> = {
		...start,
		scope: [widenedId],
		// @ts-expect-error a widened parent ID does not widen its child's authored IDs
		stage: { type: 'step', stepId: 'missing', previous: 'I1' },
	}
	void [
		deep,
		replaced,
		appended,
		widened,
		union,
		widenedNested,
		unionNested,
		variant,
		positives,
		deepPositives,
		initialWaiting,
		explicitFinal,
		appendedFinal,
		replacedFinal,
		broadStep,
		unionPaths,
		widenedNestedPaths,
		unionNestedPaths,
		variantPaths,
		restored,
		incapableSibling,
		missingStandalone,
		missingChain,
		standaloneNested,
		fakeScope,
		ordinaryNested,
		ordinaryComposed,
		standaloneFinal,
		finalResume,
		initialResume,
		incapableEntry,
		incapableInner,
		wrongNestedStep,
		wrongDeepScope,
		wrongDeepStep,
		variantEntryResume,
		missingUnionId,
		wrongWidenedInner,
	]
}
void knownInvocationAddresses
