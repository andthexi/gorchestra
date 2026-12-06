import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import {
	Binding,
	InvocationHistory,
	Node,
	Registry,
	type HistoryContext,
	type PreparedNodeAST,
} from '@gorchestra/nodes'

import { nodeDefinition } from '../node'
import { admit, checkpoint } from './family-fixture'

const reference = { type: 'reference', module: 'work', export: 'Work', version: 'v1' } as const
function host(exports: Record<string, unknown>): HistoryContext {
	return {
		registry: new Registry({ backends: [{ load: () => ({ status: 'success', version: 'v1', exports }) }] }),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}
function root(node: PreparedNodeAST = reference) {
	return { id: 'I1', run: ['E1'], scope: [], stage: { type: 'initial', node }, turn: { type: 'start' } }
}
async function settle(context: HistoryContext, records: Record<string, unknown>[], id: string) {
	const record = records.find((record) => record['id'] === id)
	if (record === undefined) throw new Error('Missing record')
	let history = await InvocationHistory.compile(context, JSON.stringify(records), id)
	const prepared = history.prepare()
	if (prepared !== null) record['prepared'] = checkpoint(prepared)
	history = await history.recompile(JSON.stringify(records))
	expect(history.prepare()).toBeNull()
	const returned = await history.run()
	if (returned !== null) record['returned'] = checkpoint(returned)
	history = await history.recompile(JSON.stringify(records))
	expect(await history.run()).toBeNull()
	const resolutions = vi.spyOn(context.registry, 'resolve')
	const before = resolutions.mock.calls.length
	const processed = history.process()
	expect(resolutions).toHaveBeenCalledTimes(before)
	if (processed !== null) record['processed'] = checkpoint(processed)
	history = await history.recompile(JSON.stringify(records))
	const nextBefore = resolutions.mock.calls.length
	const next = history.next()
	expect(history.next()).toEqual(next)
	expect(resolutions).toHaveBeenCalledTimes(nextBefore)
	resolutions.mockRestore()
	return { history, prepared, returned, processed, next }
}

it('rejects missing and forbidden initial input before yielding a handle without producer validation', async () => {
	const noInput = Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const input = Node.from({ input: v.string(), output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const noContext = host({ Work: noInput }),
		inputContext = host({ Work: input })
	const spy = vi.spyOn(nodeDefinition(input).input, 'validate')
	await expect(InvocationHistory.compile(noContext, [root()], 'I1')).resolves.toBeInstanceOf(InvocationHistory)
	for (const input of [undefined, null, 'forbidden'])
		await expect(
			InvocationHistory.compile(noContext, [{ ...root(), stage: { ...root().stage, input } }], 'I1'),
		).rejects.toThrow('Invalid invocation history')
	for (const stage of [root().stage, { ...root().stage, input: undefined }])
		await expect(InvocationHistory.compile(inputContext, [{ ...root(), stage }], 'I1')).rejects.toThrow(
			'Invalid invocation history',
		)
	for (const input of [null, 1]) {
		const history = await InvocationHistory.compile(
			inputContext,
			[{ ...root(), stage: { ...root().stage, input } }],
			'I1',
		)
		expect(spy).not.toHaveBeenCalled()
		expect(history.prepare()).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
		})
		spy.mockClear()
	}
	await expect(InvocationHistory.compile(noContext, JSON.stringify({ records: [] }), 'I1')).rejects.toThrow(TypeError)
})

it('runs no-input empty/nested sequences through restored absent preparation and explicit finalization', async () => {
	const calls: unknown[] = []
	const Work = Node.from({
		output: v.boolean(),
		run: (_ctx, invocation) => {
			calls.push(invocation)
			return { status: 'success', value: true }
		},
	})
	const Empty = Node.sequence({ output: v.boolean(), returns: Binding.literal(true) })
	const Nested = Node.sequence({ output: v.boolean(), returns: Binding.literal(true) }).step('work', Work)
	for (const Pipeline of [
		Empty,
		Node.sequence({ output: v.string(), returns: Binding.literal('done') }).step('nested', Nested),
	]) {
		const context = host({ Work: Pipeline })
		const records: Record<string, unknown>[] = [root()]
		let id = 'I1'
		for (;;) {
			const result = await settle(context, records, id)
			if (result.prepared?.status === 'success') expect(result.prepared.value).toBeUndefined()
			if (result.next.length === 0) {
				expect(result.processed).toEqual({ status: 'success', value: Pipeline === Empty ? true : 'done' })
				break
			}
			expect(result.next).toHaveLength(1)
			id = `I${records.length + 1}`
			records.push(admit(result.next[0]!, id))
		}
	}
	expect(calls).toEqual([{ type: 'start' }])
})

it('resumes no-input wait callbacks with saved continuation and joined local run without replay', async () => {
	const seen: unknown[] = []
	const Work = Node.from({
		output: v.boolean(),
		continuation: v.null(),
		run: async (_ctx, invocation) => {
			seen.push(invocation)
			await Promise.resolve()
			return invocation.type === 'start'
				? { status: 'wait', duration: 1, continuation: null }
				: { status: 'success', value: true }
		},
	})
	const context = host({ Work })
	const records: Record<string, unknown>[] = [root()]
	const first = await settle(context, records, 'I1')
	expect(first.processed).toEqual({ status: 'wait', duration: 1, continuation: null })
	records.push(admit(first.next[0]!, 'I2'))
	let resumed = await InvocationHistory.compile(context, records, 'I2')
	expect(resumed.prepare()).toBeNull()
	const results = await Promise.all([resumed.run(), resumed.run()])
	expect(results).toEqual([
		{ status: 'success', value: true },
		{ status: 'success', value: true },
	])
	records[1]!['returned'] = checkpoint(results[0])
	resumed = await resumed.recompile(JSON.stringify(records))
	expect(await resumed.run()).toBeNull()
	records[1]!['processed'] = checkpoint(resumed.process())
	resumed = await resumed.recompile(records)
	expect(resumed.process()).toBeNull()
	expect(resumed.next()).toEqual([])
	expect(seen).toEqual([{ type: 'start' }, { type: 'resume', continuation: null }])
})

it('rejects restored supplied no-input prepared values but preserves absent/undefined and interruption evidence', async () => {
	const Work = Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const context = host({ Work })
	for (const value of [null, 'forbidden', 1])
		await expect(
			InvocationHistory.compile(
				context,
				[{ ...root(), prepared: checkpoint({ status: 'success', value }) }],
				'I1',
			),
		).rejects.toThrow('Invalid invocation history')
	for (const prepared of [{ status: 'success' }, { status: 'success', value: undefined }]) {
		const history = await InvocationHistory.compile(context, [{ ...root(), prepared: checkpoint(prepared) }], 'I1')
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toEqual({ status: 'success', value: true })
	}
	const interruption = await InvocationHistory.compile(
		context,
		[
			{
				...root(),
				processed: checkpoint({
					status: 'failure',
					error: { code: 'interruption', message: 'Invocation interrupted' },
				}),
			},
		],
		'I1',
	)
	expect(interruption.prepare()).toBeNull()
	expect(interruption.next()).toEqual([])
	const preparationFailure = { status: 'failure', error: { code: 'execution', message: 'Node preparation failed' } }
	const failed = await InvocationHistory.compile(
		context,
		[{ ...root(), prepared: checkpoint(preparationFailure), processed: checkpoint(preparationFailure) }],
		'I1',
	)
	expect(failed.prepare()).toBeNull()
	expect(failed.next()).toEqual([])
	await expect(
		InvocationHistory.compile(
			context,
			JSON.stringify([{ ...root(), stage: { ...root().stage, input: undefined } }]),
			'I1',
		),
	).resolves.toBeInstanceOf(InvocationHistory)
})

it('prepares declared boolean AST inputs only after admission and rejects raw undefined child payloads without resolution', async () => {
	for (const input of [true, false]) {
		const ast = {
			type: 'sequence' as const,
			input,
			output: { type: 'boolean' },
			returns: { bind: 'literal' as const, value: true },
		}
		const context = host({})
		await expect(InvocationHistory.compile(context, [root(ast)], 'I1')).rejects.toThrow(
			'Invalid invocation history',
		)
		const history = await InvocationHistory.compile(
			context,
			[{ ...root(ast), stage: { ...root(ast).stage, input: null } }],
			'I1',
		)
		expect(history.prepare()?.status).toBe(input ? 'success' : 'failure')
	}
	const Work = Node.from({
		output: v.boolean(),
		continuation: v.null(),
		run: () => ({ status: 'success', value: true }),
	})
	const context = host({ Work })
	const record = {
		...root(),
		prepared: checkpoint({ status: 'success' }),
		returned: checkpoint({
			status: 'callChildren',
			children: [{ id: 'child', node: reference, input: undefined }],
			continuation: null,
		}),
	}
	const history = await InvocationHistory.compile(context, [record], 'I1')
	const resolve = vi.spyOn(context.registry, 'resolve')
	expect(history.process()).toEqual({
		status: 'failure',
		error: { code: 'execution', message: 'Node returned an unsupported outcome' },
	})
	expect(history.next()).toEqual([])
	expect(resolve).not.toHaveBeenCalled()
	resolve.mockRestore()
})

it('qualifies the entire prospective mixed child family before any host admissions', async () => {
	for (const valid of [false, true]) {
		const childrenSeen: unknown[] = []
		const Absent = Node.from({
			output: v.boolean(),
			run: (_ctx, invocation) => {
				childrenSeen.push(invocation)
				return { status: 'success', value: true }
			},
		})
		const Present = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_ctx, invocation) => {
				childrenSeen.push(invocation)
				return { status: 'success', value: true }
			},
		})
		const inputSpy = vi.spyOn(nodeDefinition(Present).input, 'validate')
		const Work = Node.from({
			output: v.boolean(),
			continuation: v.null(),
			run: (_ctx, invocation) =>
				invocation.type === 'start'
					? {
							status: 'callChildren',
							children: [
								{ id: 'absent', node: { ...reference, export: 'Absent' } },
								{
									id: 'present',
									node: { ...reference, export: 'Present' },
									...(valid ? { input: 'child' } : {}),
								},
							],
							continuation: null,
						}
					: { status: 'success', value: true },
		})
		const context = host({ Work, Absent, Present })
		const records: Record<string, unknown>[] = [root()]
		const called = await settle(context, records, 'I1')
		expect(called.processed?.status).toBe('callChildren')
		expect(called.next).toHaveLength(2)
		const original = structuredClone(records)
		const prospective = [
			...records,
			...called.next.map((instruction, index) => admit(instruction, `I${index + 2}`)),
		]
		const qualification = InvocationHistory.compile(context, prospective, 'I2')
		if (!valid) {
			await expect(qualification).rejects.toThrow('Invalid invocation history')
			expect(records).toEqual(original)
			expect(records).toHaveLength(1)
			expect(childrenSeen).toEqual([])
			expect(inputSpy).not.toHaveBeenCalled()
			continue
		}
		await qualification
		expect(childrenSeen).toEqual([])
		expect(inputSpy).not.toHaveBeenCalled()
		records.splice(0, records.length, ...prospective)
		const first = await settle(context, records, 'I2')
		expect(first.next).toEqual([])
		const second = await settle(context, records, 'I3')
		expect(second.next).toHaveLength(1)
		records.push(admit(second.next[0]!, 'I4'))
		const resumed = await settle(context, records, 'I4')
		expect(resumed.processed).toEqual({ status: 'success', value: true })
		expect(resumed.next).toEqual([])
		expect(childrenSeen).toEqual([{ type: 'start' }, { type: 'start', input: 'child' }])
		expect(inputSpy).toHaveBeenCalledTimes(1)
	}
})
