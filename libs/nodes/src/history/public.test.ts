import { v } from 'valleyed'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
	Node,
	type InvocationRecord,
	type ProcessedCallChildrenOutcome,
	type InvocationInstruction,
} from '@gorchestra/nodes'

describe('@gorchestra/nodes records', () => {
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
		const pipeline = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('initial') })
			.step('initialWork', initial, (b) => b.literal('initial'))
			.step('readonly', child, (b) => b.literal({ title: 'Draft', flags: [true, false] } as const))
			.returns(v.object({ title: v.string() }), (b) => b.literal({ title: 'Done' } as const))
		expect(pipeline).toBeInstanceOf(Node)
		type Initial = Extract<InvocationRecord<typeof pipeline>, { stage: { type: 'initial'; node: unknown } }>
		expectTypeOf<Initial['stage']['input']>().toEqualTypeOf<string>()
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
	const chain = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
		.step('initialWork', plain, (b) => b.literal('plain'))
		.step('no-continuation', plain, (b) => b.literal('plain'))
		.step('waiting', waiting, (b) => b.literal('wait'))
	const nestedWaiting = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('wait') })
		.step('initialWork', waiting, (b) => b.literal('wait'))
		.step('inner-wait', waiting, (b) => b.literal('wait'))
		.step('inner-plain', plain, (b) => b.literal('plain'))
	const nestedPlain = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
		.step('initialWork', plain, (b) => b.literal('plain'))
		.step('inner-wait', waiting, (b) => b.literal('wait'))
	const nested = chain
		.step('waiting-chain', nestedWaiting, (b) => b.literal('wait'))
		.step('plain-chain', nestedPlain, (b) => b.literal('plain'))
	const deep = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
		.step('initialWork', plain, (b) => b.literal('plain'))
		.step('outer', nested, (b) => b.literal('plain'))
	const explicit = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) }).step(
		'initialWork',
		waiting,
		(b) => b.literal('wait'),
	)
	const replaced = nestedWaiting.returns(v.number(), (b) => b.literal(1)).returns(v.boolean(), (b) => b.literal(true))
	const appended = explicit.step('after', plain, (b) => b.literal('plain'))
	const widened = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
		.step('initialWork', plain, (b) => b.literal('plain'))
		.step(widenedId, waiting, (b) => b.literal('wait'))
	const union = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
		.step('initialWork', plain, (b) => b.literal('plain'))
		.step(unionId, waiting, (b) => b.literal('wait'))
	const widenedNested = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
		.step('initialWork', plain, (b) => b.literal('plain'))
		.step(widenedId, nestedWaiting, (b) => b.literal('wait'))
	const unionNested = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
		.step('initialWork', plain, (b) => b.literal('plain'))
		.step(unionId, nestedWaiting, (b) => b.literal('wait'))
	const variant = chooseComposed
		? Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
				.step('initialWork', plain, (b) => b.literal('plain'))
				.step('variant', nestedPlain, (b) => b.literal('wait'))
		: Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('plain') })
				.step('initialWork', plain, (b) => b.literal('plain'))
				.step('variant', waiting, (b) => b.literal('wait'))
	const start = { id: 'S1', run: ['E1'], turn: { type: 'start' } } as const
	const resume = { id: 'R1', run: ['E1'], turn: { type: 'resume', from: 'S1' } } as const
	const reference = { type: 'reference', module: 'nodes', export: 'Node', version: 'v1' } as const
	const positives: readonly InvocationRecord<typeof nested>[] = [
		{ ...start, scope: [], stage: { type: 'initial', node: reference, input: 'input' } },
		{ ...start, scope: [], stage: { type: 'step', stepId: 'initialWork', previous: 'I1' } },
		{ ...start, scope: [], stage: { type: 'step', stepId: 'no-continuation', previous: 'I1' } },
		{ ...resume, scope: [], stage: { type: 'step', stepId: 'waiting', previous: 'I1' } },
		{ ...start, scope: ['waiting-chain'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['waiting-chain'], stage: { type: 'step', stepId: 'initialWork', previous: 'I1' } },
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
		{
			...resume,
			scope: ['outer', 'waiting-chain'],
			stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
		},
		{ ...resume, scope: ['outer', 'waiting-chain'], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
		{ ...start, scope: ['outer', 'waiting-chain'], stage: { type: 'final', previous: 'I1' } },
	]
	const initialWaiting: InvocationRecord<typeof waiting> = { ...resume, scope: [], stage: { type: 'initial' } }
	const missingInitial: InvocationRecord<typeof nested> = {
		...start,
		scope: [],
		// @ts-expect-error declared sequence input is required on initial admission
		stage: { type: 'initial', node: reference },
	}
	const noInput = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(true) })
	const noInputInitial: InvocationRecord<typeof noInput> = {
		...start,
		scope: [],
		stage: { type: 'initial', node: reference },
	}
	const suppliedNoInput: InvocationRecord<typeof noInput> = {
		...start,
		scope: [],
		// @ts-expect-error no-input initial admission cannot supply input
		stage: { type: 'initial', node: reference, input: 'copy' },
	}
	// @ts-expect-error a waiting producer cannot grant its sequence entry continuation
	const waitingEntryResume: InvocationRecord<typeof nested> = {
		...resume,
		scope: ['waiting-chain'],
		stage: { type: 'nested', previous: 'I1' },
	}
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
		{ ...start, scope: [widenedId], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: [widenedId], stage: { type: 'step', stepId: 'initialWork', previous: 'I1' } },
		{ ...resume, scope: [widenedId], stage: { type: 'step', stepId: 'inner-wait', previous: 'I1' } },
	]
	const unionNestedPaths: readonly InvocationRecord<typeof unionNested>[] = [
		{ ...start, scope: ['first'], stage: { type: 'nested', previous: 'I1' } },
		{ ...resume, scope: ['first'], stage: { type: 'step', stepId: 'initialWork', previous: 'I1' } },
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
		missingInitial,
		noInput,
		noInputInitial,
		suppliedNoInput,
		waitingEntryResume,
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
