import type { Pipe, PipeInput, PipeOutput } from 'valleyed'
import { v } from 'valleyed'

import { Node } from '@gorchestra/nodes'
import type {
	ChildRequest,
	ChildResult,
	ExecutionContext,
	FailureDetails,
	JSONCompatible,
	JSONValue,
	ProcessedNodeOutcome,
	RawNodeOutcome,
} from '@gorchestra/nodes'

type Assert<Condition extends true> = Condition
type Equal<Left, Right> =
	(<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
		? (<Value>() => Value extends Right ? 1 : 2) extends <Value>() => Value extends Left ? 1 : 2
			? true
			: false
		: false

const inputPipe = v.string().pipe((value) => value.length)
const outputPipe = v.string().pipe(Number)
const errorPipe = v.string().pipe((value) => value.length)
const continuationPipe = v.string()
const processedContinuationPipe = v.string().pipe(Number)
const childRequest: ChildRequest = {
	node: { source: 'catalog', package: 'child-package', node: 'entry' },
	input: { raw: true },
}
const invalidArrayPipe = v.custom<(string | undefined)[]>((value) => Array.isArray(value))
const invalidObjectPipe = v.custom<{ value: Date }>((value) => value instanceof Date)
const invalidUnionPipe = v.custom<{ bad: Date } | { ok: string }>(() => true)
const requiredUndefinedPipe = v.custom<{ required: undefined }>(() => true)
const requiredUnionPipe = v.custom<{ required: string | undefined }>(() => true)
const callablePipe = v.custom<() => string>((value) => typeof value === 'function')
const constructablePipe = v.custom<abstract new () => object>((value) => typeof value === 'function')

const node = Node.from({
	input: inputPipe,
	output: outputPipe,
	error: errorPipe,
	continuation: continuationPipe,
	run: (context) => {
		const input: number = context.getInput()
		const turn = context.getTurn()
		if (turn.type === 'resume') {
			const continuation: string = turn.continuation
			void continuation
		}
		const child: Promise<ChildResult> = context.getChildResult('child')
		void child
		return { status: 'success', value: String(input) }
	},
})

const withoutError = Node.from({
	input: inputPipe,
	output: outputPipe,
	run: () => ({ status: 'success', value: 'raw' }),
})
const withoutInput = Node.from({
	output: outputPipe,
	run: () => ({ status: 'success', value: 'raw' }),
})
const withoutContinuation = Node.from({
	input: inputPipe,
	output: outputPipe,
	run: () => ({ status: 'success', value: 'raw' }),
})
const transformedContinuation = Node.from({
	input: inputPipe,
	output: outputPipe,
	continuation: processedContinuationPipe,
	run: (context: ExecutionContext<number, typeof processedContinuationPipe>) => {
		const input: number = context.getInput()
		const turn = context.getTurn()
		if (turn.type === 'resume') {
			const continuation: number = turn.continuation
			void continuation
		}
		void input
		return { status: 'success', value: 'raw' }
	},
})

type RawOutcome = RawNodeOutcome<typeof outputPipe, typeof errorPipe, typeof processedContinuationPipe>
type ProcessedOutcome = ProcessedNodeOutcome<typeof outputPipe, typeof errorPipe, typeof processedContinuationPipe>

type PublicNodeTypeProof = [
	Assert<Equal<PipeInput<typeof inputPipe>, string>>,
	Assert<Equal<PipeOutput<typeof inputPipe>, number>>,
	Assert<Parameters<typeof node.prepare>[0] extends { getInput(): unknown } ? true : false>,
	Assert<Equal<ReturnType<typeof withoutInput.prepare>, { status: 'success' }>>,
	Assert<Equal<RawOutcome['status'], 'success' | 'error' | 'failure' | 'wait' | 'callChildren'>>,
	Assert<Equal<ProcessedOutcome['status'], 'success' | 'error' | 'failure' | 'wait' | 'callChildren'>>,
	Assert<Equal<Extract<RawOutcome, { status: 'success' }>['value'], string>>,
	Assert<Equal<Extract<ProcessedOutcome, { status: 'success' }>['value'], number>>,
	Assert<Equal<Extract<RawOutcome, { status: 'error' }>['error'], string>>,
	Assert<Equal<Extract<ProcessedOutcome, { status: 'error' }>['error'], number>>,
	Assert<Equal<Extract<RawOutcome, { status: 'wait' }>['continuation'], string>>,
	Assert<Equal<Extract<ProcessedOutcome, { status: 'wait' }>['continuation'], number>>,
	Assert<Equal<ReturnType<typeof withoutError.process>['status'], 'success' | 'failure'>>,
	Assert<Equal<ReturnType<typeof withoutContinuation.process>['status'], 'success' | 'failure'>>,
	Assert<Equal<ReturnType<Parameters<typeof withoutInput.run>[0]['getInput']>, undefined>>,
	Assert<Equal<ReturnType<Parameters<typeof withoutInput.run>[0]['getTurn']>, { type: 'start' }>>,
	Assert<
		Equal<
			ReturnType<Parameters<typeof node.run>[0]['getTurn']>,
			{ type: 'start' } | { type: 'resume'; continuation: string }
		>
	>,
	Assert<
		Equal<
			ReturnType<ExecutionContext<number, typeof processedContinuationPipe>['getTurn']>,
			{ type: 'start' } | { type: 'resume'; continuation: number }
		>
	>,
	Assert<Equal<ChildResult['status'], 'success' | 'error' | 'failure' | 'none' | 'pending'>>,
	Assert<Equal<Extract<ChildResult, { status: 'success' }>['value'], JSONValue | undefined>>,
	Assert<Equal<Extract<ChildResult, { status: 'failure' }>['error'], FailureDetails>>,
	Assert<Equal<ChildRequest['node'], { source: string; package: string; node: string; selector?: string }>>,
	Assert<Equal<JSONCompatible<undefined>, true>>,
	Assert<Equal<JSONCompatible<() => string>, false>>,
	Assert<Equal<JSONCompatible<abstract new () => object>, false>>,
	Assert<Equal<JSONCompatible<readonly (string | undefined)[]>, false>>,
	Assert<Equal<JSONCompatible<{ value?: string }>, true>>,
	Assert<Equal<JSONCompatible<{ required: undefined }>, false>>,
	Assert<Equal<JSONCompatible<{ required: string | undefined }>, false>>,
	Assert<Equal<JSONCompatible<{ bad: Date } | { ok: string }>, false>>,
	Assert<Equal<JSONCompatible<{ nested: { ok?: string } }>, true>>,
]

function provesPublicTypes<Proof extends PublicNodeTypeProof>(_proof: Proof): void {}
provesPublicTypes(null as unknown as PublicNodeTypeProof)
void node
void withoutInput
void transformedContinuation
void childRequest

const optionalUndefinedPipe = v.string().pipe((value): readonly (string | undefined)[] => [value])
const optionalUndefinedOutput: PipeOutput<typeof optionalUndefinedPipe> = ['value', undefined]
void optionalUndefinedOutput
void optionalUndefinedPipe
const undefinedOutputNode = Node.from({
	output: v.undefined(),
	run: () => ({ status: 'success', value: undefined }),
})
void undefinedOutputNode

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest
	it('rejects an invalid output Pipe synchronously before authored behavior', () => {
		let businessEffects = 0
		expect(() =>
			Node.from({
				output: {} as typeof inputPipe,
				run: () => {
					businessEffects += 1
					return { status: 'success', value: 'raw' }
				},
			}),
		).toThrow(TypeError)
		expect(businessEffects).toBe(0)
	})
}

const withoutErrorOutcome = Node.from({
	input: inputPipe,
	output: outputPipe,
	run: () => ({ status: 'success', value: 'raw' }),
})
void withoutErrorOutcome

const resumedTurn: ReturnType<ExecutionContext<number, typeof continuationPipe>['getTurn']> = {
	type: 'resume',
	continuation: '1',
}
void resumedTurn
void withoutError
void withoutContinuation

function rejectInvalidNodeAuthoringExamples(): void {
	// @ts-expect-error JSON contract output Pipe rejects required undefined members.
	Node.from({ output: requiredUndefinedPipe, run: () => ({ status: 'success', value: { required: undefined } }) })
	// @ts-expect-error JSON contract output Pipe rejects required members including undefined.
	Node.from({ output: requiredUnionPipe, run: () => ({ status: 'success', value: { required: undefined } }) })
	// @ts-expect-error JSON contract input Pipe rejects required undefined members.
	Node.from({ input: requiredUndefinedPipe, output: v.string(), run: () => ({ status: 'success', value: 'ok' }) })
	// @ts-expect-error JSON contract input Pipe rejects required members including undefined.
	Node.from({ input: requiredUnionPipe, output: v.string(), run: () => ({ status: 'success', value: 'ok' }) })
	const invalidRequiredUndefinedErrorNode = {
		output: v.string(),
		error: requiredUndefinedPipe,
		run: () => ({ status: 'error' as const, error: { required: undefined } }),
	}
	// @ts-expect-error JSON contract error Pipe rejects required undefined members.
	Node.from(invalidRequiredUndefinedErrorNode)
	const invalidRequiredUnionErrorNode = {
		output: v.string(),
		error: requiredUnionPipe,
		run: () => ({ status: 'error' as const, error: { required: undefined } }),
	}
	// @ts-expect-error JSON contract error Pipe rejects required members including undefined.
	Node.from(invalidRequiredUnionErrorNode)
	const invalidRequiredUndefinedContinuationNode = {
		output: v.string(),
		continuation: requiredUndefinedPipe,
		run: () => ({ status: 'wait' as const, duration: 1, continuation: { required: undefined } }),
	}
	// @ts-expect-error JSON contract continuation Pipe rejects required undefined members.
	Node.from(invalidRequiredUndefinedContinuationNode)
	const invalidRequiredUnionContinuationNode = {
		output: v.string(),
		continuation: requiredUnionPipe,
		run: () => ({ status: 'wait' as const, duration: 1, continuation: { required: undefined } }),
	}
	// @ts-expect-error JSON contract continuation Pipe rejects required members including undefined.
	Node.from(invalidRequiredUnionContinuationNode)
	// @ts-expect-error JSON contract Pipe input and output reject undefined array elements.
	Node.from({ output: invalidArrayPipe, run: () => ({ status: 'success', value: [] }) })
	// @ts-expect-error JSON contract Pipe input and output reject non-JSON object values.
	Node.from({ output: invalidObjectPipe, run: () => ({ status: 'success', value: { value: new Date() } }) })
	// @ts-expect-error JSON contract output Pipe rejects every non-JSON union member.
	Node.from({ output: invalidUnionPipe, run: () => ({ status: 'success', value: { bad: new Date() } }) })
	// @ts-expect-error JSON contract input Pipe rejects every non-JSON union member.
	Node.from({ input: invalidUnionPipe, output: v.string(), run: () => ({ status: 'success', value: 'ok' }) })
	const invalidErrorNode = {
		output: v.string(),
		error: invalidUnionPipe,
		run: () => ({ status: 'error' as const, error: { bad: new Date() } }),
	}
	// @ts-expect-error JSON contract error Pipe rejects every non-JSON union member.
	Node.from(invalidErrorNode)
	const invalidContinuationNode = {
		output: v.string(),
		continuation: invalidUnionPipe,
		run: () => ({ status: 'wait' as const, duration: 1, continuation: { bad: new Date() } }),
	}
	// @ts-expect-error JSON contract continuation Pipe rejects every non-JSON union member.
	Node.from(invalidContinuationNode)
	// @ts-expect-error A Node without an error Pipe cannot return a domain error.
	const errorOutcome: ReturnType<typeof withoutErrorOutcome.run> = Promise.resolve({ status: 'error', error: 'raw' })
	void errorOutcome
	const withoutContinuationWait = {
		input: inputPipe,
		output: outputPipe,
		run: (): RawNodeOutcome<typeof outputPipe, undefined, typeof continuationPipe> => ({
			status: 'wait',
			duration: 1,
			continuation: 'resume',
		}),
	}
	// @ts-expect-error A Node without a continuation Pipe cannot return a wait outcome.
	Node.from(withoutContinuationWait)
	const callableInput = {
		input: callablePipe,
		output: outputPipe,
		run: () => ({ status: 'success', value: 'raw' }),
	}
	// @ts-expect-error JSON contract input Pipe rejects callable values.
	Node.from(callableInput)
	const callableOutput = {
		output: callablePipe,
		run: () => ({ status: 'success', value: () => 'not JSON' }),
	}
	// @ts-expect-error JSON contract output Pipe rejects callable values.
	Node.from(callableOutput)
	const constructableInput = {
		input: constructablePipe,
		output: outputPipe,
		run: () => ({ status: 'success', value: 'raw' }),
	}
	// @ts-expect-error JSON contract input Pipe rejects constructable values.
	Node.from(constructableInput)
	const constructableOutput = {
		output: constructablePipe,
		run: () => ({ status: 'success', value: class {} }),
	}
	// @ts-expect-error JSON contract output Pipe rejects constructable values.
	Node.from(constructableOutput)
}

function rejectInvalidEmittedNodeContracts(): void {
	const invalidUnionOutput: Pipe<{ bad: Date } | { ok: string }, { bad: Date } | { ok: string }> = invalidUnionPipe
	const invalidOutputNode = {
		output: invalidUnionOutput,
		run: () => ({ status: 'success' as const, value: { bad: new Date() } }),
	}
	// @ts-expect-error Emitted public declarations reject every non-JSON union output member.
	Node.from(invalidOutputNode)
	const invalidInputNode = {
		input: invalidUnionPipe,
		output: v.string(),
		run: () => ({ status: 'success' as const, value: 'ok' }),
	}
	// @ts-expect-error Emitted public declarations reject every non-JSON union input member.
	Node.from(invalidInputNode)
	const invalidErrorNode = {
		output: v.string(),
		error: invalidUnionPipe,
		run: () => ({ status: 'error' as const, error: { bad: new Date() } }),
	}
	// @ts-expect-error Emitted public declarations reject every non-JSON union error member.
	Node.from(invalidErrorNode)
	const invalidContinuationNode = {
		output: v.string(),
		continuation: invalidUnionPipe,
		run: () => ({ status: 'wait' as const, duration: 1, continuation: { bad: new Date() } }),
	}
	// @ts-expect-error Emitted public declarations reject every non-JSON union continuation member.
	Node.from(invalidContinuationNode)
}

void rejectInvalidNodeAuthoringExamples
void rejectInvalidEmittedNodeContracts
