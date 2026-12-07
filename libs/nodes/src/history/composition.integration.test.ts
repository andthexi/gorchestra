import { v } from 'valleyed'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
	InvocationHistory,
	Node,
	Registry,
	type HistoryContext,
	type InvocationInstruction,
	type InvocationRecord,
	type PreparedNodeAST,
} from '@gorchestra/nodes'

function checkpoint<T>(outcome: T) {
	return { at: 'host checkpoint', outcome }
}
function admission(node: PreparedNodeAST, input?: unknown, id = 'I1', run: string[] = ['E1']) {
	return {
		id,
		run,
		scope: [],
		stage: { type: 'initial', node, ...(input === undefined ? {} : { input }) },
		turn: { type: 'start' },
	}
}
function host(node: unknown): HistoryContext {
	return {
		registry: new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Pipeline: node } }) }],
		}),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}
const reference = { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' } as const
async function execute(context: HistoryContext, initial: ReturnType<typeof admission>) {
	const records: Record<string, unknown>[] = [initial]
	const instructions: InvocationInstruction[] = []
	const outcomes: unknown[] = []
	let current = initial.id
	for (;;) {
		const record = records.find((record) => record['id'] === current)!
		let history = await InvocationHistory.compile(context, JSON.stringify(records), current)
		expect(history.next()).toEqual([])
		const prepared = history.prepare()
		expect(prepared).not.toBeNull()
		record['prepared'] = checkpoint(prepared)
		history = await history.recompile(JSON.stringify(records))
		expect(history.prepare()).toBeNull()
		const returned = await history.run()
		if (returned !== null) record['returned'] = checkpoint(returned)
		history = await history.recompile(JSON.stringify(records))
		expect(await history.run()).toBeNull()
		const processed = history.process()
		expect(processed).not.toBeNull()
		record['processed'] = checkpoint(processed)
		outcomes.push(processed)
		history = await history.recompile(JSON.stringify(records))
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toBeNull()
		expect(history.process()).toBeNull()
		expect(history.canWork()).toBe(false)
		const next = history.next()
		expect(history.next()).toEqual(next)
		if (next.length === 0) break
		expect(next).toHaveLength(1)
		const instruction = next[0]!
		instructions.push(instruction)
		current = `I${records.length + 1}`
		records.push({
			id: current,
			run: instruction.run,
			scope: instruction.scope,
			stage: instruction.stage,
			turn: instruction.turn,
		})
		const admitted = await history.recompile(JSON.stringify(records))
		expect(admitted.next()).toEqual([])
	}
	return { records, instructions, outcomes }
}

describe('Ordered and nested composition execution', () => {
	it('executes nested original callbacks and separate finalizers through actual instructions and JSON checkpoints', async () => {
		const calls: string[] = []
		const Start = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => {
				calls.push(`start:${invocation.input}`)
				return { status: 'success', value: 'Pipeline output' }
			},
		})
		const Document = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => {
				calls.push(`document:${invocation.input}`)
				return { status: 'success', value: `Document:${invocation.input}` }
			},
		})
		const Review = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				calls.push(`review:${invocation.input}`)
				return { status: 'success', value: true }
			},
		})
		const Reviewed = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
			.step('initialWork', Document, (b) => b.literal('Nested input'))
			.step('review', Review, (b) => b.literal('Review input'))
		const Pipeline = Node.sequence({
			input: v.string(),
			output: v.string(),
			returns: (b) => b.literal('Pipeline output'),
		})
			.step('initialWork', Start, (b) => b.literal('Root input'))
			.step('reviewed', Reviewed, (b) => b.literal('Nested input'))
		const result = await execute(host(Pipeline), admission(reference, 'Root input'))
		expect(calls).toEqual(['start:Root input', 'document:Nested input', 'review:Review input'])
		expect(result.instructions).toEqual([
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: [],
				stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
				turn: { type: 'start' },
			},
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: ['reviewed'],
				stage: { type: 'nested', previous: 'I2' },
				turn: { type: 'start' },
			},
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: ['reviewed'],
				stage: { type: 'step', stepId: 'initialWork', previous: 'I3' },
				turn: { type: 'start' },
			},
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: ['reviewed'],
				stage: { type: 'step', stepId: 'review', previous: 'I4' },
				turn: { type: 'start' },
			},
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: ['reviewed'],
				stage: { type: 'final', previous: 'I5' },
				turn: { type: 'start' },
			},
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: [],
				stage: { type: 'final', previous: 'I6' },
				turn: { type: 'start' },
			},
		])
		expect(result.outcomes).toEqual([
			{ status: 'success', value: 'Root input' },
			{ status: 'success', value: 'Pipeline output' },
			{ status: 'success', value: 'Nested input' },
			{ status: 'success', value: 'Document:Nested input' },
			{ status: 'success', value: true },
			{ status: 'success', value: true },
			{ status: 'success', value: 'Pipeline output' },
		])
		expect(JSON.stringify(result.records.at(-1)?.['prepared'])).toBe(
			'{"at":"host checkpoint","outcome":{"status":"success"}}',
		)
	})
	it('keeps explicit return separate from original output and executes later cleanup before finalization', async () => {
		const calls: string[] = []
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				calls.push('initial')
				return { status: 'success', value: 'Original string' }
			},
		})
		const child = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				calls.push(invocation.input)
				return { status: 'success', value: false }
			},
		})
		const pipeline = Node.sequence({
			input: v.string(),
			output: v.string(),
			returns: (b) => b.literal('Original string'),
		})
			.step('initialWork', initial, (b) => b.literal('Root'))
			.step('review', child, (b) => b.literal('review'))
			.returns(v.boolean(), (b) => b.literal(true))
			.step('cleanup', child, (b) => b.literal('cleanup'))
		const result = await execute(host(pipeline), admission(reference, 'Root'))
		expect(calls).toEqual(['initial', 'review', 'cleanup'])
		expect(result.outcomes).toEqual([
			{ status: 'success', value: 'Root' },
			{ status: 'success', value: 'Original string' },
			{ status: 'success', value: false },
			{ status: 'success', value: false },
			{ status: 'success', value: true },
		])
		expect(result.instructions.at(-1)?.stage).toEqual({ type: 'final', previous: 'I4' })
		type SelectedRecord = InvocationRecord<typeof pipeline>
		expectTypeOf<NonNullable<SelectedRecord['prepared']>['outcome']>().toEqualTypeOf<
			| { status: 'success'; value?: string | undefined }
			| { status: 'failure'; error: { code: 'validation'; boundary: 'input'; message: 'Node validation failed' } }
			| { status: 'failure'; error: { code: 'execution'; message: 'Node preparation failed' } }
			| { status: 'failure'; error: { code: 'binding'; message: 'Binding evaluation failed' } }
		>()
		expectTypeOf<
			Extract<NonNullable<SelectedRecord['processed']>['outcome'], { status: 'success' }>['value']
		>().toEqualTypeOf<string | boolean>()
	})

	it('executes deeper scopes with repeated local IDs without flattening or wrapper invocations', async () => {
		const calls: string[] = []
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => {
				calls.push(invocation.input)
				return { status: 'success', value: invocation.input }
			},
		})
		const inner = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
			.step('initialWork', initial, (b) => b.literal('inner'))
			.step('same', initial, (b) => b.literal('leaf'))
		const middle = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('middle') })
			.step('initialWork', initial, (b) => b.literal('middle'))
			.step('same', inner, (b) => b.literal('inner'))
		const outer = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
			.step('initialWork', initial, (b) => b.literal('root'))
			.step('same', middle, (b) => b.literal('middle'))
			.step('after', initial, (b) => b.literal('after'))
		const result = await execute(host(outer), admission(reference, 'root'))
		expect(calls).toEqual(['root', 'middle', 'inner', 'leaf', 'after'])
		expect(result.instructions.map(({ scope, stage }) => [scope, stage])).toEqual([
			[[], { type: 'step', stepId: 'initialWork', previous: 'I1' }],
			[['same'], { type: 'nested', previous: 'I2' }],
			[['same'], { type: 'step', stepId: 'initialWork', previous: 'I3' }],
			[['same', 'same'], { type: 'nested', previous: 'I4' }],
			[['same', 'same'], { type: 'step', stepId: 'initialWork', previous: 'I5' }],
			[['same', 'same'], { type: 'step', stepId: 'same', previous: 'I6' }],
			[['same', 'same'], { type: 'final', previous: 'I7' }],
			[['same'], { type: 'final', previous: 'I8' }],
			[[], { type: 'step', stepId: 'after', previous: 'I9' }],
			[[], { type: 'final', previous: 'I10' }],
		])
		expect(result.outcomes.at(-1)).toEqual({ status: 'success', value: 'root' })
		expect(result.outcomes[1]).toEqual({ status: 'success', value: 'root' })
		expect(result.outcomes[3]).toEqual({ status: 'success', value: 'middle' })
		expect(result.outcomes[5]).toEqual({ status: 'success', value: 'inner' })
	})

	it('honors omitted/false AST input and output schemas at the owning boundaries', async () => {
		const context = host(undefined)
		for (const [node, expected] of [
			[
				{ type: 'sequence', output: true, returns: { bind: 'literal', value: true } },
				[{ status: 'success' }, { status: 'success', value: true }],
			],
			[
				{ type: 'sequence', input: false, output: true, returns: { bind: 'literal', value: true } },
				[
					{
						status: 'failure',
						error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
					},
				],
			],
			[
				{ type: 'sequence', output: false, returns: { bind: 'literal', value: true } },
				[
					{ status: 'success' },
					{
						status: 'failure',
						error: { code: 'validation', boundary: 'output', message: 'Node validation failed' },
					},
				],
			],
		] as const) {
			const result = await execute(context, admission(node, 'input' in node ? null : undefined))
			expect(JSON.parse(JSON.stringify(result.outcomes))).toEqual(expected)
		}
	})

	it('restores captured multi-module sequence Scope using exact prepared bytes without moving selectors', async () => {
		const calls: string[] = []
		const requests: unknown[] = []
		const Document = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => {
				calls.push(`document:${invocation.input}`)
				return { status: 'success', value: invocation.input }
			},
		})
		const Review = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				calls.push(`review:${invocation.input}`)
				return { status: 'success', value: true }
			},
		})
		const backend = {
			load: (request: { module: string; selector?: string; version?: string }) => {
				requests.push({ ...request })
				return request.module === 'documents'
					? { status: 'success' as const, version: 'doc-v1', exports: { Document } }
					: { status: 'success' as const, version: 'review-v2', exports: { Review } }
			},
		}
		const registry = new Registry({ backends: [backend] })
		const resolved = await registry.resolve({
			type: 'sequence',
			definitions: {
				Document: { type: 'reference', module: 'documents', export: 'Document', selector: 'stable' },
				Review: { type: 'reference', module: 'reviews', export: 'Review', selector: 'latest' },
				Reviewed: {
					type: 'sequence',
					steps: [
						{ id: 'document', type: 'Document', input: { bind: 'literal', value: 'Doc input' } },
						{ id: 'review', type: 'Review', input: { bind: 'literal', value: 'Review input' } },
					],
					output: true,
					returns: { bind: 'literal', value: true },
				},
			},
			steps: [{ id: 'reviewed', type: 'Reviewed' }],
			output: true,
			returns: { bind: 'literal', value: 'Root final' },
		})
		if (resolved.status !== 'success') throw new Error('Expected prepared sequence')
		const saved = JSON.stringify(resolved.ast)
		requests.length = 0
		const restarted = {
			registry: new Registry({ backends: [backend] }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		}
		const result = await execute(restarted, admission(resolved.ast))
		expect(calls).toEqual(['document:Doc input', 'review:Review input'])
		expect(result.outcomes.at(-1)).toEqual({ status: 'success', value: 'Root final' })
		expect(requests).toEqual([
			{ module: 'documents', version: 'doc-v1' },
			{ module: 'reviews', version: 'review-v2' },
		])
		expect(JSON.stringify(result.records[0]?.['stage'])).toBe(
			JSON.stringify({ type: 'initial', node: resolved.ast }),
		)
		expect(JSON.stringify(resolved.ast)).toBe(saved)
	})

	it('passes omitted AST step input only to a no-input child and rejects declared-input omission', async () => {
		const observations: unknown[] = []
		const accepting = Node.from({
			output: v.boolean(),
			run: (_context, invocation) => {
				observations.push(invocation)
				return { status: 'success', value: true }
			},
		})
		const rejecting = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: () => {
				throw new Error('Must not run')
			},
		})
		for (const node of [accepting, rejecting]) {
			const context = host(node)
			const ast = {
				type: 'sequence',
				definitions: { Child: reference },
				steps: [{ id: 'child', type: 'Child' }],
				output: true,
				returns: { bind: 'literal', value: true },
			} as const
			if (node === rejecting) {
				const result = await context.registry.resolve(ast)
				expect(result.status).toBe('failure')
				if (result.status !== 'failure' || result.error.code !== 'validation')
					throw new Error('Expected presence rejection')
				expect(result.error.pipeError.messages.map((message) => message.path)).toContain('steps.0.input')
			} else {
				const result = await execute(context, admission(ast))
				expect(result.outcomes.at(-1)).toEqual({ status: 'success', value: true })
			}
		}
		expect(observations).toEqual([{ type: 'start' }])
	})
	it('rejects skipped, cross-scope, unfinished, cyclic and competing stage lineages independently of ordering', async () => {
		const original = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: 'root' }),
		})
		const inner = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
			.step('initialWork', original, (b) => b.literal('inner'))
			.step('review', original, (b) => b.literal('review'))
		const pipeline = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
			.step('initialWork', original, (b) => b.literal('root'))
			.step('reviewed', inner, (b) => b.literal('inner'))
			.step('cleanup', original, (b) => b.literal('cleanup'))
		const context = host(pipeline)
		const { records } = await execute(context, admission(reference, 'root'))
		const frameworkRoot = records[0]!
		const settledRoot = records[1]!
		const nested = records[2]!
		const innerWork = records[3]!
		const review = records[4]!
		const nestedFinal = records[5]!
		const cleanup = records[6]!
		const outerFinal = records[7]!
		const planning = await InvocationHistory.compile(context, [frameworkRoot, settledRoot], 'I2')
		expect(planning.next()[0]?.stage).toEqual({ type: 'nested', previous: 'I2' })
		const reversed = await InvocationHistory.compile(context, [...records].reverse(), 'I8')
		expect(reversed.canWork()).toBe(false)
		expect(reversed.next()).toEqual([])
		const withoutFinal = await InvocationHistory.compile(context, records.slice(0, -1).reverse(), 'I7')
		expect(withoutFinal.next()[0]?.stage).toEqual({ type: 'final', previous: 'I7' })
		for (const invalid of [
			[settledRoot, { ...cleanup, stage: { type: 'step', stepId: 'cleanup', previous: 'I2' } }],
			[settledRoot, { ...outerFinal, stage: { type: 'final', previous: 'I2' } }],
			[settledRoot, nested, { ...outerFinal, stage: { type: 'final', previous: 'I3' } }],
			[
				settledRoot,
				nested,
				innerWork,
				review,
				{ ...cleanup, stage: { type: 'step', stepId: 'cleanup', previous: 'I5' } },
			],
			[settledRoot, { ...nested, scope: [] }],
			[settledRoot, { ...nested, scope: ['wrong'] }],
			[settledRoot, { ...nested, scope: ['reviewed', 'review'] }],
			[settledRoot, { ...nested, stage: { type: 'step', stepId: 'reviewed', previous: 'I2' } }],
			[settledRoot, nested, innerWork, { ...review, scope: [] }],
			[settledRoot, { ...nested, stage: { type: 'nested', previous: 'missing' } }],
			[settledRoot, { ...nested, stage: { type: 'nested', previous: 'I3' } }],
			[settledRoot, { ...nested, stage: { type: 'nested', previous: 'I5' } }, innerWork, review],
			[settledRoot, nested, { ...nested, id: 'competing' }],
			[
				settledRoot,
				nested,
				innerWork,
				review,
				nestedFinal,
				cleanup,
				outerFinal,
				{ ...outerFinal, id: 'competing-final' },
			],
			[settledRoot, { ...nested, stage: { type: 'nested', previous: 'I2', node: reference } }],
			[settledRoot, { ...nested, stage: { type: 'nested', previous: 'I2', input: 'forged' } }],
			[
				settledRoot,
				nested,
				innerWork,
				{ ...review, stage: { type: 'step', stepId: 'review', previous: 'I4', node: reference } },
			],
			[
				settledRoot,
				nested,
				innerWork,
				review,
				{ ...nestedFinal, prepared: checkpoint({ status: 'success', value: null }) },
			],
			[settledRoot, { ...nested, turn: { type: 'resume', from: 'I2' } }],
			[settledRoot, { ...nested, run: ['Other'] }],
			[
				settledRoot,
				admission(reference, 'other', 'Other-root', ['Other']),
				{
					...settledRoot,
					id: 'Other-work',
					run: ['Other'],
					stage: { type: 'step', stepId: 'initialWork', previous: 'Other-root' },
				},
				{ ...nested, run: ['Other'] },
			],
		]) {
			await expect(InvocationHistory.compile(context, [frameworkRoot, ...invalid], 'I1')).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		}
		for (const processed of [
			undefined,
			{ status: 'error', error: 'no' },
			{ status: 'failure', error: { code: 'execution', message: 'no' } },
		]) {
			const predecessor = {
				...settledRoot,
				returned: checkpoint({
					status: processed?.status ?? 'success',
					value: 'raw',
					error: processed?.status === 'error' ? 'no' : { code: 'execution', message: 'no' },
				}),
				processed: processed === undefined ? undefined : checkpoint(processed),
			}
			await expect(
				InvocationHistory.compile(context, [frameworkRoot, predecessor, nested], 'I1'),
			).rejects.toThrow(new TypeError('Invalid invocation history'))
		}
		const interruption = {
			...settledRoot,
			prepared: undefined,
			returned: undefined,
			processed: checkpoint({
				status: 'failure',
				error: { code: 'interruption', message: 'Invocation interrupted' },
			}),
		}
		await expect(InvocationHistory.compile(context, [frameworkRoot, interruption, nested], 'I1')).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
		const malformedProcessed = {
			...settledRoot,
			returned: checkpoint({ status: 'wait', duration: 1, continuation: null }),
			processed: checkpoint({ status: 'wait', duration: 1, continuation: null }),
		}
		await expect(
			InvocationHistory.compile(context, [frameworkRoot, malformedProcessed, nested], 'I1'),
		).rejects.toThrow(new TypeError('Invalid invocation history'))
		const suspended = {
			...settledRoot,
			returned: checkpoint({ status: 'wait', duration: 1, continuation: null }),
			processed: undefined,
		}
		await expect(InvocationHistory.compile(context, [frameworkRoot, suspended, nested], 'I1')).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
	})

	it('does not admit successors from raw returns, errors, preparation failures or later cleanup failure', async () => {
		const calls: string[] = []
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				calls.push('initial')
				return { status: 'success', value: 'root' }
			},
		})
		const cleanup = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: () => {
				calls.push('cleanup')
				return { status: 'failure', error: { code: 'execution', message: 'Cleanup stopped' } }
			},
		})
		const pipeline = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
			.step('initialWork', initial, (b) => b.literal('root'))
			.step('cleanup', cleanup, (b) => b.literal('input'))
		const result = await execute(host(pipeline), admission(reference, 'root'))
		expect(calls).toEqual(['initial', 'cleanup'])
		expect(result.records).toHaveLength(3)
		expect(result.outcomes.at(-1)).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Cleanup stopped' },
		})
		const rejected = await execute(host(pipeline), admission(reference, 42))
		expect(rejected.records).toHaveLength(1)
		expect(calls).toEqual(['initial', 'cleanup'])
		const rawRecord = {
			...admission(reference, 'root'),
			prepared: checkpoint({ status: 'success', value: 'root' }),
			returned: checkpoint({ status: 'success', value: 'root' }),
		}
		const raw = await InvocationHistory.compile(host(pipeline), [rawRecord], 'I1')
		expect(raw.next()).toEqual([])
	})

	it('forwards the originating nested domain error unchanged and refuses the aggregate callback capability', async () => {
		const calls: string[] = []
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				calls.push('initial')
				return { status: 'success', value: 'root' }
			},
		})
		const errorContract = v.define<{ code?: string }, { code?: string }>(() => ({}), {
			schema: () => ({
				type: 'object',
				properties: { code: { type: 'string', default: 'review-error' } },
				required: ['code'],
				additionalProperties: false,
			}),
		})
		const child = Node.from({
			input: v.string(),
			output: v.string(),
			error: errorContract,
			run: () => {
				calls.push('child')
				return { status: 'error', error: {} }
			},
		})
		const nested = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
			.step('initialWork', initial, (b) => b.literal('nested'))
			.step('review', child, (b) => b.literal('review'))
		const result = await execute(
			host(
				Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
					.step('initialWork', initial, (b) => b.literal('root'))
					.step('nested', nested, (b) => b.literal('nested')),
			),
			admission(reference, 'root'),
		)
		expect(calls).toEqual(['initial', 'initial', 'child'])
		expect(result.outcomes.at(-1)).toEqual({ status: 'error', error: { code: 'review-error' } })
		expect(result.records.at(-1)?.['returned']).toEqual(checkpoint({ status: 'error', error: {} }))
		expect(result.records.at(-1)?.['stage']).toEqual({ type: 'step', stepId: 'review', previous: 'I4' })
		expect(result.records.at(-1)?.['scope']).toEqual(['nested'])
		const illegalDefinition = {
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success' as const, value: 'root' }),
		}
		Reflect.set(illegalDefinition, 'run', () => ({ status: 'error', error: {} }))
		const illegal = Node.from(illegalDefinition)
		if (!(illegal instanceof Node)) throw new Error('Expected Node')
		const denied = await execute(
			host(
				Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
					.step('initialWork', illegal, (b) => b.literal('root'))
					.step('child', child, (b) => b.literal('input')),
			),
			admission(reference, 'root'),
		)
		expect(denied.outcomes).toEqual([
			{ status: 'success', value: 'root' },
			{ status: 'failure', error: { code: 'execution', message: 'Node returned an unsupported outcome' } },
		])
		expect(calls).toEqual(['initial', 'initial', 'child'])
	})

	it('selects exact full-run paths across overlapping roots and never redirects settled target work', async () => {
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => ({ status: 'success', value: invocation.input }),
		})
		const context = host(
			Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
				.step('initialWork', initial, (b) => b.literal('root'))
				.step('child', initial, (b) => b.literal('child')),
		)
		const runs = [['E1/a/b'], ['E1-a-b'], ['E2/a/b']]
		const records = runs.map((run, index) => ({
			...admission(reference, `root-${index}`, `R${index}`, run),
			prepared: checkpoint({ status: 'success', value: `root-${index}` }),
			returned: checkpoint({ status: 'success', value: `out-${index}` }),
			processed: checkpoint({ status: 'success', value: `out-${index}` }),
		}))
		for (let index = 0; index < records.length; index++) {
			const history = await InvocationHistory.compile(context, [...records].reverse(), `R${index}`)
			expect(history.canWork()).toBe(false)
			expect(history.next()).toEqual([
				{
					execution: { type: 'advance' },
					run: runs[index],
					scope: [],
					stage: { type: 'step', stepId: 'initialWork', previous: `R${index}` },
					turn: { type: 'start' },
				},
			])
		}
	})
	it('runs whole code-authored multi-module exports by saved exact identity after Registry restart', async () => {
		const observations: string[] = []
		const requests: unknown[] = []
		const Document = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => {
				observations.push(`document:${invocation.input}`)
				return { status: 'success', value: 'Document public' }
			},
		})
		const Review = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				observations.push(`review:${invocation.input}`)
				return { status: 'success', value: true }
			},
		})
		const leaves = new Registry({
			backends: [
				{
					load: (request) =>
						request.module === 'documents'
							? { status: 'success', version: 'doc-v1', exports: { Document } }
							: { status: 'success', version: 'review-v2', exports: { Review } },
				},
			],
		})
		const document = await leaves.resolve({
			type: 'reference',
			module: 'documents',
			export: 'Document',
			selector: 'stable',
		})
		const review = await leaves.resolve({
			type: 'reference',
			module: 'reviews',
			export: 'Review',
			selector: 'latest',
		})
		if (document.status !== 'success' || review.status !== 'success')
			throw new Error('Expected actual imported Nodes')
		const pipeline = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
			.step('initialWork', document.node, (b) => b.literal<'Document input'>('Document input'))
			.step('review', review.node, (b) => b.literal<'Review input'>('Review input'))
			.returns(v.boolean(), (b) => b.literal(true))
		const backend = {
			load: (request: { module: string; version?: string; selector?: string }) => {
				requests.push({ ...request })
				return { status: 'success' as const, version: 'pipeline-v3', exports: { Pipeline: pipeline } }
			},
		}
		const prepared = await new Registry({ backends: [backend] }).resolve({
			type: 'reference',
			module: 'pipelines',
			export: 'Pipeline',
			selector: 'stable',
		})
		if (prepared.status !== 'success') throw new Error('Expected whole composition')
		expect(prepared.ast).toEqual({
			type: 'reference',
			module: 'pipelines',
			export: 'Pipeline',
			version: 'pipeline-v3',
		})
		requests.length = 0
		const context = {
			registry: new Registry({ backends: [backend] }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		}
		const result = await execute(context, admission(prepared.ast, 'Document input'))
		expect(observations).toEqual(['document:Document input', 'review:Review input'])
		expect(result.outcomes.at(-1)).toEqual({ status: 'success', value: true })
		expect(requests).toEqual([{ module: 'pipelines', version: 'pipeline-v3' }])
	})

	it('preserves nested wait evidence and describes same-stage resumption rather than terminal completion', async () => {
		let calls = 0
		const original = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: 'root' }),
		})
		const waitingAuthor = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => {
				calls += 1
				return { status: 'wait', duration: 1, continuation: null }
			},
		})
		const waiting = Node.sequence({
			input: v.string(),
			output: v.string(),
			returns: (b) => b.literal('never'),
		}).step('initialWork', waitingAuthor, (b) => b.literal('input'))
		const context = host(
			Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
				.step('initialWork', original, (b) => b.literal('root'))
				.step('waiting', waiting, (b) => b.literal('input')),
		)
		const root = {
			...admission(reference, 'root'),
			prepared: checkpoint({ status: 'success', value: 'root' }),
			returned: checkpoint({ status: 'success', value: 'root' }),
			processed: checkpoint({ status: 'success', value: 'root' }),
		}
		const initialWork = {
			id: 'I2',
			run: ['E1'],
			scope: [],
			stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
			turn: { type: 'start' },
			prepared: checkpoint({ status: 'success', value: 'root' }),
			returned: checkpoint({ status: 'success', value: 'root' }),
			processed: checkpoint({ status: 'success', value: 'root' }),
		}
		const nestedBoundary = {
			id: 'I3',
			run: ['E1'],
			scope: ['waiting'],
			stage: { type: 'nested', previous: 'I2' },
			turn: { type: 'start' },
			prepared: checkpoint({ status: 'success', value: 'input' }),
			returned: checkpoint({ status: 'success', value: 'input' }),
			processed: checkpoint({ status: 'success', value: 'input' }),
		}
		const saved = [root, initialWork, nestedBoundary]
		const start = await InvocationHistory.compile(context, saved, 'I3')
		const next = start.next()[0]!
		const record = { id: 'I4', run: next.run, scope: next.scope, stage: next.stage, turn: next.turn }
		const history = await InvocationHistory.compile(context, [...saved, record], 'I4')
		const prepared = history.prepare()
		const raw = await history.run()
		expect(raw).toEqual({ status: 'wait', duration: 1, continuation: null })
		expect(history.process()).toEqual({ status: 'wait', duration: 1, continuation: null })
		expect(history.canWork()).toBe(false)
		expect(history.next()).toEqual([
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: ['waiting'],
				stage: { type: 'step', stepId: 'initialWork', previous: 'I3' },
				turn: { type: 'resume', from: 'I4' },
			},
		])
		const restored = await history.recompile(
			JSON.stringify([...saved, { ...record, prepared: checkpoint(prepared), returned: checkpoint(raw) }]),
		)
		expect(await restored.run()).toBeNull()
		expect(restored.process()).toEqual({ status: 'wait', duration: 1, continuation: null })
		expect(restored.next()).toEqual(history.next())
		expect(calls).toBe(1)
	})
	it('preserves recognized malformed ordinary and final raw envelopes for later own-boundary processing', async () => {
		const initial = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: 'root' }),
		})
		const child = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: () => ({ status: 'success', value: true }),
		})
		const context = host(
			Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
				.step('initialWork', initial, (b) => b.literal('root'))
				.step('child', child, (b) => b.literal('child')),
		)
		const root = {
			...admission(reference, 'root'),
			prepared: checkpoint({ status: 'success', value: 'root' }),
			returned: checkpoint({ status: 'success', value: 'root' }),
			processed: checkpoint({ status: 'success', value: 'root' }),
		}
		const childRecord = {
			id: 'I3',
			run: ['E1'],
			scope: [],
			stage: { type: 'step', stepId: 'child', previous: 'I2' },
			turn: { type: 'start' },
			prepared: checkpoint({ status: 'success', value: 'child' }),
		}
		const initialWork = {
			id: 'I2',
			run: ['E1'],
			scope: [],
			stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
			turn: { type: 'start' },
			prepared: checkpoint({ status: 'success', value: 'root' }),
			returned: checkpoint({ status: 'success', value: 'root' }),
			processed: checkpoint({ status: 'success', value: 'root' }),
		}
		for (const raw of [
			{ status: 'success' },
			{ status: 'success', value: 'invalid', arbitrary: { retained: true } },
		]) {
			const history = await InvocationHistory.compile(
				context,
				JSON.stringify([root, initialWork, { ...childRecord, returned: checkpoint(raw) }]),
				'I3',
			)
			expect(await history.run()).toBeNull()
			expect(history.next()).toEqual([])
			expect(history.process()).toEqual({
				status: 'failure',
				error: { code: 'validation', boundary: 'output', message: 'Node validation failed' },
			})
			expect(history.next()).toEqual([])
		}
		const childSuccess = {
			...childRecord,
			returned: checkpoint({ status: 'success', value: true }),
			processed: checkpoint({ status: 'success', value: true }),
		}
		const final = {
			id: 'I4',
			run: ['E1'],
			scope: [],
			stage: { type: 'final', previous: 'I3' },
			turn: { type: 'start' },
			prepared: checkpoint({ status: 'success' }),
			returned: checkpoint({ status: 'success', value: 'invalid' }),
		}
		const history = await InvocationHistory.compile(context, [root, initialWork, childSuccess, final], 'I4')
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toBeNull()
		expect(history.process()).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'output', message: 'Node validation failed' },
		})
		expect(history.next()).toEqual([])
	})
	it('rejects advancement from an established legal producer error or Failure without revalidating its payload', async () => {
		const original = Node.from({
			input: v.string(),
			output: v.string(),
			error: v.string(),
			run: () => ({ status: 'error', error: 'saved error' }),
		})
		const context = host(
			Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('root') })
				.step('initialWork', original, (b) => b.literal('root'))
				.step('later', original, (b) => b.literal('later')),
		)
		for (const outcome of [
			{ status: 'error', error: 'saved error' },
			{ status: 'failure', error: { code: 'execution', message: 'saved failure' } },
		] as const) {
			const root = {
				...admission(reference, 'root'),
				prepared: checkpoint({ status: 'success', value: 'root' }),
				returned: checkpoint({ status: 'success', value: 'root' }),
				processed: checkpoint({ status: 'success', value: 'root' }),
			}
			const producer = {
				id: 'I2',
				run: ['E1'],
				scope: [],
				stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
				turn: { type: 'start' },
				prepared: checkpoint({ status: 'success', value: 'root' }),
				returned: checkpoint(outcome),
				processed: checkpoint(outcome),
			}
			const history = await InvocationHistory.compile(context, [root, producer], 'I2')
			expect(history.next()).toEqual([])
			const successor = {
				id: 'I3',
				run: ['E1'],
				scope: [],
				stage: { type: 'step', stepId: 'later', previous: 'I2' },
				turn: { type: 'start' },
			}
			await expect(history.recompile([root, producer, successor])).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		}
	})
	it('retains original string producer output and explicit string final return after independent boolean children', async () => {
		const calls: string[] = []
		const original = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				calls.push('initial')
				return { status: 'success', value: 'Saved original string' }
			},
		})
		const child = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				calls.push(invocation.input)
				return { status: 'success', value: false }
			},
		})
		const result = await execute(
			host(
				Node.sequence({
					input: v.string(),
					output: v.string(),
					returns: (b) => b.literal('Saved original string'),
				})
					.step('initialWork', original, (b) => b.literal('root'))
					.step('one', child, (b) => b.literal('one'))
					.step('two', child, (b) => b.literal('two')),
			),
			admission(reference, 'root'),
		)
		expect(calls).toEqual(['initial', 'one', 'two'])
		expect(result.outcomes).toEqual([
			{ status: 'success', value: 'root' },
			{ status: 'success', value: 'Saved original string' },
			{ status: 'success', value: false },
			{ status: 'success', value: false },
			{ status: 'success', value: 'Saved original string' },
		])
		expect(result.instructions.at(-1)?.stage).toEqual({ type: 'final', previous: 'I4' })
	})
})

function typedRecords() {
	const original = Node.from({
		input: v.string(),
		output: v.string(),
		run: () => ({ status: 'success', value: 'root' }),
	})
	type Record = InvocationRecord<typeof original>
	void original
	const root = {
		...admission(reference, 'root'),
		scope: [] as const,
		stage: { type: 'initial' as const, node: reference, input: 'root' },
		turn: { type: 'start' as const },
	}
	const prepared = { ...root, prepared: checkpoint({ status: 'success' as const, value: 'root' }) }
	const valid: Record = { ...prepared, returned: checkpoint({ status: 'success' as const, value: 'result' }) }
	void valid
	// @ts-expect-error Original string preparation cannot omit its processed value.
	const absentInput: Record = { ...root, prepared: checkpoint({ status: 'success' }) }
	void absentInput
	// @ts-expect-error A callback without error capability has no typed raw error variant.
	const error: Record = { ...prepared, returned: checkpoint({ status: 'error', error: 'bad' }) }
	void error
	// @ts-expect-error A callback without continuation capability has no typed raw suspension variant.
	const wait: Record = { ...prepared, returned: checkpoint({ status: 'wait', duration: 1, continuation: null }) }
	void wait
	// @ts-expect-error Advance stages cannot repeat root admission payloads.
	const extraNode: Record = { ...prepared, stage: { type: 'step', stepId: 'later', previous: 'I1', node: reference } }
	void extraNode
}
void typedRecords
