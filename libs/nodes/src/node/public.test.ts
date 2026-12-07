import { v } from 'valleyed'
import { describe, expect, expectTypeOf, it } from 'vitest'

import { Node, type JSONValue, type NodeContract, type NodeAST, type RunContext } from '@gorchestra/nodes'

function callbackContextTypes() {
	const invalid = (runtime: RunContext) => {
		// @ts-expect-error fixed limits cannot be replaced
		runtime.limits = { maxChildrenPerCall: 10, maxPayloadBytes: 1_048_576 }
	}
	void invalid
}
void callbackContextTypes

type NodeChannels<N> =
	N extends Node<infer I, infer O, infer E, infer C, infer S>
		? { input: I; output: O; error: E; continuation: C; stages: S }
		: never

describe('@gorchestra/nodes authoring', () => {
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

	it('checks rejected combinations without executing invalid authoring examples', () => {
		const typeCheckedOnly = () => {
			// @ts-expect-error undefined is not a Node contract payload
			const invalidContract: NodeContract<undefined> = v.undefined()
			void invalidContract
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
			// @ts-expect-error error outcomes require an error contract
			Node.from({
				input: v.string(),
				output: v.string(),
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
		const base = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('Draft') })
		const composed = base
			.step('initialWork', initial, (b) => b.literal('Draft'))
			.returns(v.number(), (b) => b.literal(1))
			.step('review', child, (b) => b.literal({ title: 'Draft' }))
		expect(composed).toBeInstanceOf(Node)
		type Channels = NodeChannels<typeof composed>
		expectTypeOf<Channels['input']>().toEqualTypeOf<string>()
		expectTypeOf<Channels['output']>().toEqualTypeOf<number>()
		expectTypeOf<Channels['error']>().toEqualTypeOf<{ reason: string }>()
		expectTypeOf<Channels['continuation']>().toBeNever()
		expectTypeOf<Channels['stages']['initialOutput']>().toEqualTypeOf<string>()
		expectTypeOf<Channels['stages']['initialError']>().toBeNever()
		expectTypeOf<keyof Channels['stages']['steps']>().toEqualTypeOf<'initialWork' | 'review'>()
		expectTypeOf<Channels['stages']['steps']['initialWork']>().toEqualTypeOf<{ input: string; output: string }>()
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
			base.step('review', child, (b) => b.literal({ title: false }))
			// @ts-expect-error return contract cannot widen to the Binding value
			base.returns(v.boolean(), (b) => b.literal('wrong'))
			// @ts-expect-error callbacks are not Bindings
			base.step('review', child, () => ({ title: 'Draft' }))
			// @ts-expect-error Bindings are required
			base.step('review', child)
			// @ts-expect-error non-Nodes do not grant input inference
			base.step('review', {}, (b) => b.literal({ title: 'Draft' }))
			// @ts-expect-error return requires actual contract
			base.returns({ type: 'string' }, (b) => b.literal('Draft'))
			const invalid: NodeAST = {
				type: 'sequence',
				// @ts-expect-error typed schema data cannot include executable functions
				output: { custom: () => true },
				returns: { bind: 'literal', value: true },
			}
			void invalid
		}
		const replaced = composed.returns(v.null(), (b) => b.literal(null))
		expect(replaced).toBeInstanceOf(Node)
		expectTypeOf<
			Extract<NodeChannels<typeof replaced>['stages']['outcome'], { status: 'success' }>['value']
		>().toEqualTypeOf<string | boolean | null>()
		expectTypeOf<NodeChannels<typeof replaced>['output']>().toEqualTypeOf<null>()
		const nested = base
			.step('initialWork', initial, (b) => b.literal('Draft'))
			.step('nested', replaced, (b) => b.literal('Draft'))
		expect(nested).toBeInstanceOf(Node)
		expectTypeOf<NodeChannels<typeof nested>['stages']['steps']['nested']>().toEqualTypeOf<{
			input: string
			output: null
		}>()
		expectTypeOf(checkedOnly).toBeFunction()
	})
})
