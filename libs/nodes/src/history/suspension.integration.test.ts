import { v } from 'valleyed'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
	InvocationHistory,
	Node,
	Registry,
	type HistoryContext,
	type InvocationInstruction,
	type InvocationRecord,
	type JSONValue,
} from '@gorchestra/nodes'

const reference = { type: 'reference', module: 'waiting', export: 'Work', version: 'v1' } as const
function admission(input: unknown = { title: 'original' }, id = 'I1', run: readonly string[] = ['E1']) {
	return { id, run, scope: [], stage: { type: 'initial', node: reference, input }, turn: { type: 'start' } }
}
function context(node: unknown): HistoryContext {
	return {
		registry: new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Work: node } }) }],
		}),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}
function checkpoint<T>(outcome: T) {
	return { at: 'host checkpoint', outcome }
}
function admitted(instruction: InvocationInstruction, id: string) {
	return { id, run: instruction.run, scope: instruction.scope, stage: instruction.stage, turn: instruction.turn }
}
const executionFailure = (message = 'Node returned an unsupported outcome') => ({
	status: 'failure',
	error: { code: 'execution', message },
})
const validationFailure = {
	status: 'failure',
	error: { code: 'validation', boundary: 'continuation', message: 'Node validation failed' },
}

async function drive(host: HistoryContext, records: Record<string, unknown>[], id: string) {
	let history = await InvocationHistory.compile(host, JSON.stringify(records), id)
	const record = records.find((record) => record['id'] === id)!
	const prepared = history.prepare()
	if (prepared !== null) record['prepared'] = checkpoint(prepared)
	history = await history.recompile(JSON.stringify(records))
	const returned = await history.run()
	if (returned !== null) record['returned'] = checkpoint(returned)
	history = await history.recompile(JSON.stringify(records))
	expect(await history.run()).toBeNull()
	const processed = history.process()
	if (processed !== null) record['processed'] = checkpoint(processed)
	const next = history.next()
	expect(history.canWork()).toBe(false)
	expect(history.process()).toBeNull()
	history = await history.recompile(JSON.stringify(records))
	expect(history.next()).toEqual(next)
	return { history, next, returned, processed }
}

describe('actual wait processing and resume lineage', () => {
	it('defaults detached continuation, restores original input and immediate processed continuation across successive turns', async () => {
		const observations: unknown[] = []
		let pipes = 0
		const continuation = v.define<{ phase?: string }, { phase?: string }>(
			() => {
				pipes += 1
				return {}
			},
			{
				schema: () => ({
					type: 'object',
					properties: { phase: { type: 'string', default: 'first' } },
					required: ['phase'],
					additionalProperties: false,
				}),
			},
		)
		const node = Node.from({
			input: v.object({ title: v.string() }),
			output: v.string(),
			continuation,
			run: (runtime, invocation) => {
				observations.push(structuredClone(invocation))
				expect(Object.keys(runtime).sort()).toEqual(['getChildResult', 'limits'])
				expect(Object.isFrozen(runtime.limits)).toBe(true)
				invocation.input.title = 'author mutation'
				switch (invocation.type) {
					case 'start':
						return { status: 'wait', duration: 0.25, continuation: {} }
					case 'resume':
						return invocation.continuation.phase === 'first'
							? { status: 'wait', duration: 2, continuation: { phase: 'second' } }
							: { status: 'success', value: 'finished' }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const host = context(node)
		const records: Record<string, unknown>[] = [admission()]
		const first = await drive(host, records, 'I1')
		expect(first.returned).toEqual({ status: 'wait', duration: 0.25, continuation: {} })
		expect(first.processed).toEqual({ status: 'wait', duration: 0.25, continuation: { phase: 'first' } })
		expect(first.next).toEqual([
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: [],
				stage: { type: 'initial' },
				turn: { type: 'resume', from: 'I1' },
			},
		])
		records[0]!['returned'] = checkpoint({ status: 'wait', duration: 0.25, continuation: { phase: 'wrong raw' } })
		records.push(admitted(first.next[0]!, 'I2'))
		const old = await first.history.recompile(JSON.stringify(records))
		expect(old.next()).toEqual([])
		const second = await drive(host, records, 'I2')
		expect(records[1]).not.toHaveProperty('prepared')
		expect(second.next[0]?.turn).toEqual({ type: 'resume', from: 'I2' })
		records.push(admitted(second.next[0]!, 'I3'))
		records.reverse()
		const third = await drive(host, records, 'I3')
		expect(third.processed).toEqual({ status: 'success', value: 'finished' })
		expect(third.next).toEqual([])
		expect(observations).toEqual([
			{ type: 'start', input: { title: 'original' } },
			{ type: 'resume', input: { title: 'original' }, continuation: { phase: 'first' } },
			{ type: 'resume', input: { title: 'original' }, continuation: { phase: 'second' } },
		])
		expect(pipes).toBe(0)
	})
})

describe('wait boundary validation and cumulative records', () => {
	it('preserves an actual recognized malformed wait return until safe processing failure', async () => {
		const raw = { status: 'wait', duration: 'private invalid duration', continuation: null }
		const node: unknown = Reflect.apply(Node.from, Node, [
			{ input: v.string(), output: v.string(), continuation: v.null(), run: () => raw },
		])
		const history = await InvocationHistory.compile(context(node), [admission('original')], 'I1')
		history.prepare()
		expect(await history.run()).toEqual(raw)
		expect(history.process()).toEqual(executionFailure())
		expect(raw.duration).toBe('private invalid duration')
		expect(history.next()).toEqual([])
	})
	it.each([0, -1, NaN, Infinity, -Infinity, '1', null, undefined])(
		'retains raw invalid duration %j and settles unsupported outcome',
		async (duration) => {
			const node = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: () => ({ status: 'wait', duration: 1, continuation: null }),
			})
			const raw = { status: 'wait', duration, continuation: null }
			const records = [
				{
					...admission('original'),
					prepared: checkpoint({ status: 'success', value: 'original' }),
					returned: checkpoint(raw),
				},
			]
			const history = await InvocationHistory.compile(context(node), records, 'I1')
			expect(await history.run()).toBeNull()
			expect(history.process()).toEqual(executionFailure())
			expect(raw).toEqual({ status: 'wait', duration, continuation: null })
			expect(history.next()).toEqual([])
			await expect(history.recompile([{ ...records[0], processed: checkpoint(raw) }])).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		},
	)
	it.each([
		{ status: 'wait', continuation: null },
		{ status: 'wait', duration: 1, continuation: null, extra: 'private' },
	])('rejects malformed wait envelope after retaining raw evidence %j', async (raw) => {
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => ({ status: 'wait', duration: 1, continuation: null }),
		})
		const history = await InvocationHistory.compile(
			context(node),
			JSON.stringify([
				{
					...admission('original'),
					prepared: checkpoint({ status: 'success', value: 'original' }),
					returned: checkpoint(raw),
				},
			]),
			'I1',
		)
		expect(history.process()).toEqual(executionFailure())
		expect(history.next()).toEqual([])
	})
	it.each([null, '', 0, false, {}, []])(
		'preserves valid continuation %j without empty/null coercion',
		async (continuation) => {
			const contract = v.define<JSONValue, JSONValue>(() => null, { schema: () => ({}) })
			const node = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: contract,
				run: () => ({ status: 'wait', duration: 1, continuation }),
			})
			const result = await drive(context(node), [admission('original')], 'I1')
			expect(result.processed).toEqual({ status: 'wait', duration: 1, continuation })
		},
	)
	it('distinguishes ordinary continuation rejection, absence and original capability from other stage capabilities', async () => {
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.string(),
			run: () => ({ status: 'wait', duration: 1, continuation: 'ok' }),
		})
		const host = context(node)
		for (const raw of [
			{ status: 'wait', duration: 1, continuation: 42 },
			{ status: 'wait', duration: 1 },
		]) {
			const history = await InvocationHistory.compile(
				host,
				[
					{
						...admission('original'),
						prepared: checkpoint({ status: 'success', value: 'original' }),
						returned: checkpoint(raw),
					},
				],
				'I1',
			)
			expect(history.process()).toEqual(validationFailure)
			expect(history.next()).toEqual([])
		}
		const original = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: 'ok' }),
		})
		const pipeline = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('ok') })
			.step('initialWork', original, (b) => b.literal('original'))
			.step('capable', node, (b) => b.literal('child'))
		const prefix: Record<string, unknown>[] = [admission('original')]
		await drive(context(pipeline), prefix, 'I1')
		const producer = {
			id: 'P1',
			run: ['E1'],
			scope: [],
			stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
			turn: { type: 'start' },
			prepared: checkpoint({ status: 'success', value: 'original' }),
		}
		const raw = { status: 'wait', duration: 1, continuation: 'ok' }
		const framework = structuredClone(prefix[0]!)
		framework['returned'] = checkpoint(raw)
		delete framework['processed']
		const frameworkHistory = await InvocationHistory.compile(context(pipeline), [framework], 'I1')
		expect(frameworkHistory.process()).toEqual(executionFailure())
		await expect(frameworkHistory.recompile([{ ...framework, processed: checkpoint(raw) }])).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
		const history = await InvocationHistory.compile(
			context(pipeline),
			[...prefix, { ...producer, returned: checkpoint(raw) }],
			'P1',
		)
		expect(history.process()).toEqual(executionFailure())
		await expect(
			history.recompile([
				...prefix,
				{
					...producer,
					returned: checkpoint(raw),
					processed: checkpoint(raw),
				},
			]),
		).rejects.toThrow(new TypeError('Invalid invocation history'))
	})
	it('contains real recursive continuation validator exceptions without rewriting raw evidence', async () => {
		const recursive = v.define<JSONValue, JSONValue>(() => ({}), {
			schema: () => ({ type: 'object', properties: { next: { $ref: '#' } } }),
		})
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: recursive,
			run: () => ({ status: 'wait', duration: 1, continuation: {} }),
		})
		const cyclic: { next?: unknown } = {}
		cyclic.next = cyclic
		const raw = { status: 'wait', duration: 1, continuation: cyclic }
		const history = await InvocationHistory.compile(
			context(node),
			[
				{
					...admission('original'),
					prepared: checkpoint({ status: 'success', value: 'original' }),
					returned: checkpoint(raw),
				},
			],
			'I1',
		)
		expect(history.process()).toEqual(executionFailure('Node processing failed'))
		expect(history.process()).toBeNull()
		expect(raw.continuation.next).toBe(cyclic)
	})
	it('processes actual child calls into exact detached requests and admission instructions', async () => {
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => ({ status: 'callChildren', children: [{ id: 'child', node: reference }], continuation: null }),
		})
		const history = await InvocationHistory.compile(context(node), [admission('original')], 'I1')
		history.prepare()
		expect(await history.run()).toEqual({
			status: 'callChildren',
			children: [{ id: 'child', node: reference }],
			continuation: null,
		})
		expect(history.process()).toEqual({
			status: 'callChildren',
			children: [{ id: 'child', node: reference, run: ['E1', 'child'] }],
			continuation: null,
		})
		expect(history.canWork()).toBe(false)
		expect(history.next()).toEqual([
			{
				execution: { type: 'admit', node: reference },
				run: ['E1', 'child'],
				scope: [],
				stage: { type: 'initial' },
				turn: { type: 'start' },
			},
		])
	})
})

describe('exact same-stage lineage and successful completing turns', () => {
	it('stops sequence progression on an actual resumed original domain error without aggregate reprocessing', async () => {
		const observations: unknown[] = []
		const error = v.define<{ reason?: string }, { reason?: string }>(() => ({}), {
			schema: () => ({
				type: 'object',
				properties: { reason: { type: 'string', default: 'denied' } },
				required: ['reason'],
			}),
		})
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			error,
			continuation: v.null(),
			run: (_context, invocation) => {
				observations.push(structuredClone(invocation))
				switch (invocation.type) {
					case 'start':
						return { status: 'wait', duration: 1, continuation: null }
					case 'resume':
						return { status: 'error', error: {} }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const later = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				throw new Error('Later work must not run')
			},
		})
		const host = context(
			Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('final') })
				.step('initialWork', node, (b) => b.literal('original'))
				.step('later', later, (b) => b.literal('later')),
		)
		const records: Record<string, unknown>[] = [admission('original')]
		const framework = await drive(host, records, 'I1')
		records.push(admitted(framework.next[0]!, 'P1'))
		const first = await drive(host, records, 'P1')
		records.push(admitted(first.next[0]!, 'I2'))
		const second = await drive(host, records, 'I2')
		expect(second.returned).toEqual({ status: 'error', error: {} })
		expect(second.processed).toEqual({ status: 'error', error: { reason: 'denied' } })
		expect(second.next).toEqual([])
		expect(observations).toEqual([
			{ type: 'start', input: 'original' },
			{ type: 'resume', input: 'original', continuation: null },
		])
	})
	it('resumes nested entries and ordinary steps then enables exact inner final and outer successor', async () => {
		const seen: unknown[] = []
		const waiting = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: (_context, invocation) => {
				seen.push(structuredClone(invocation))
				switch (invocation.type) {
					case 'start':
						return { status: 'wait', duration: 1, continuation: null }
					case 'resume':
						return { status: 'success', value: `${invocation.input}:done` }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const original = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => ({ status: 'success', value: invocation.input }),
		})
		const nested = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
			.step('initialWork', waiting, (b) => b.literal('entry'))
			.step('same', waiting, (b) => b.literal('inner'))
		const pipeline = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('final') })
			.step('initialWork', original, (b) => b.literal('root'))
			.step('same', nested, (b) => b.literal('entry'))
			.step('after', original, (b) => b.literal('after'))
		const host = context(pipeline)
		const records: Record<string, unknown>[] = [admission('root')]
		let id = 'I1'
		for (;;) {
			const { next } = await drive(host, records, id)
			if (next.length === 0) break
			id = `I${records.length + 1}`
			records.push(admitted(next[0]!, id))
		}
		expect(records.map((record) => [record['id'], record['scope'], record['stage'], record['turn']])).toEqual([
			['I1', [], { type: 'initial', node: reference, input: 'root' }, { type: 'start' }],
			['I2', [], { type: 'step', stepId: 'initialWork', previous: 'I1' }, { type: 'start' }],
			['I3', ['same'], { type: 'nested', previous: 'I2' }, { type: 'start' }],
			['I4', ['same'], { type: 'step', stepId: 'initialWork', previous: 'I3' }, { type: 'start' }],
			['I5', ['same'], { type: 'step', stepId: 'initialWork', previous: 'I3' }, { type: 'resume', from: 'I4' }],
			['I6', ['same'], { type: 'step', stepId: 'same', previous: 'I5' }, { type: 'start' }],
			['I7', ['same'], { type: 'step', stepId: 'same', previous: 'I5' }, { type: 'resume', from: 'I6' }],
			['I8', ['same'], { type: 'final', previous: 'I7' }, { type: 'start' }],
			['I9', [], { type: 'step', stepId: 'after', previous: 'I8' }, { type: 'start' }],
			['I10', [], { type: 'final', previous: 'I9' }, { type: 'start' }],
		])
		expect(records.at(-1)?.['processed']).toEqual(checkpoint({ status: 'success', value: 'final' }))
		expect(records[1]?.['processed']).toEqual(checkpoint({ status: 'success', value: 'root' }))
		expect(records[4]?.['processed']).toEqual(checkpoint({ status: 'success', value: 'entry:done' }))
		expect(records[6]?.['processed']).toEqual(checkpoint({ status: 'success', value: 'inner:done' }))
		expect(seen).toEqual([
			{ type: 'start', input: 'entry' },
			{ type: 'resume', input: 'entry', continuation: null },
			{ type: 'start', input: 'inner' },
			{ type: 'resume', input: 'inner', continuation: null },
		])
		const restored = await InvocationHistory.compile(host, JSON.stringify([...records].reverse()), 'I7')
		expect(restored.next()).toEqual([])
		for (const [target, stage] of [
			['I6', { type: 'step', stepId: 'same', previous: 'I4' }],
			['I7', { type: 'step', stepId: 'same', previous: 'I2' }],
			['I8', { type: 'final', previous: 'I6' }],
			['I9', { type: 'step', stepId: 'after', previous: 'I5' }],
		]) {
			await expect(
				InvocationHistory.compile(
					host,
					records.map((record) => (record['id'] === target ? { ...record, stage } : record)),
					'I10',
				),
			).rejects.toThrow(new TypeError('Invalid invocation history'))
		}
	})
	it('rejects missing/self/cyclic/competing or unrelated resumes and corrupt cumulative evidence independently of list order', async () => {
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => ({ status: 'wait', duration: 1, continuation: null }),
		})
		const host = context(node)
		const wait = { status: 'wait', duration: 1, continuation: null }
		const start = {
			...admission('original'),
			prepared: checkpoint({ status: 'success', value: 'original' }),
			returned: checkpoint(wait),
			processed: checkpoint(wait),
		}
		const resume = {
			id: 'I2',
			run: ['E1'],
			scope: [],
			stage: { type: 'initial' },
			turn: { type: 'resume', from: 'I1' },
		}
		const interruption = checkpoint({
			status: 'failure',
			error: { code: 'interruption', message: 'Invocation interrupted' },
		})
		const corrupt: unknown[] = [
			[{ ...start, processed: checkpoint({ ...wait, duration: 2 }) }, resume],
			[{ ...start, returned: checkpoint({ ...wait, duration: 'invalid' }) }, resume],
			[start, { ...resume, turn: { type: 'resume', from: 'missing' } }],
			[start, { ...resume, turn: { type: 'resume', from: 'I2' } }],
			[
				start,
				{
					...resume,
					turn: { type: 'resume', from: 'I3' },
					returned: checkpoint(wait),
					processed: checkpoint(wait),
				},
				{
					...resume,
					id: 'I3',
					turn: { type: 'resume', from: 'I2' },
					returned: checkpoint(wait),
					processed: checkpoint(wait),
				},
			],
			[start, resume, { ...resume, id: 'I3' }],
			[start, { ...resume, scope: ['wrong'] }],
			[start, { ...resume, run: ['E2'] }, admission('other', 'J1', ['E2'])],
			[start, { ...resume, run: ['E', 'a/b'] }, admission('other', 'J1', ['E', 'a/b'])],
			[start, { ...resume, stage: { type: 'step', stepId: 'wrong', previous: 'I1' } }],
			[start, { ...resume, stage: { type: 'initial', node: reference } }],
			[start, { ...resume, stage: { type: 'initial', input: 'copy' } }],
			[start, { ...resume, prepared: checkpoint({ status: 'success', value: 'copy' }) }],
			[{ ...start, prepared: undefined }, resume],
			[{ ...start, processed: undefined }, resume],
			[{ ...start, returned: undefined }, resume],
			[{ ...start, processed: checkpoint({ status: 'success', value: 'not wait' }) }, resume],
			[
				{
					...start,
					prepared: checkpoint({
						status: 'failure',
						error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
					}),
				},
				resume,
			],
			[start, { ...resume, processed: checkpoint({ status: 'success', value: 'no raw' }) }],
			[start, { ...resume, returned: checkpoint({ status: 'success', value: 'ok' }), processed: interruption }],
			[{ ...start, turn: { type: 'start', from: 'extra' } }, resume],
			[start, { ...resume, stage: { type: 'final', previous: 'I1' } }],
		]
		for (const records of corrupt) {
			await expect(InvocationHistory.compile(host, records, 'I2')).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		}
		const ready = await InvocationHistory.compile(host, JSON.stringify([resume, start]), 'I2')
		expect(ready.prepare()).toBeNull()
		expect(ready.next()).toEqual([])
		const settled = await ready.recompile(JSON.stringify([{ ...resume, processed: interruption }, start]))
		expect(settled.prepare()).toBeNull()
		expect(await settled.run()).toBeNull()
		expect(settled.process()).toBeNull()
		expect(settled.next()).toEqual([])
	})
	it('settles processed-only resume interruption without duplicate checkpoints or replay', async () => {
		let calls = 0
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => {
				calls += 1
				return { status: 'wait', duration: 1, continuation: null }
			},
		})
		const records: Record<string, unknown>[] = [admission('original')]
		const host = context(node)
		const first = await drive(host, records, 'I1')
		const interruption = checkpoint({
			status: 'failure',
			error: { code: 'interruption', message: 'Invocation interrupted' },
		})
		records.push({ ...admitted(first.next[0]!, 'I2'), processed: interruption })
		const settled = await InvocationHistory.compile(host, JSON.stringify(records), 'I2')
		expect(settled.canWork()).toBe(false)
		expect(settled.prepare()).toBeNull()
		expect(await settled.run()).toBeNull()
		expect(settled.process()).toBeNull()
		expect(settled.next()).toEqual([])
		expect(records[1]).not.toHaveProperty('prepared')
		expect(records[1]).not.toHaveProperty('returned')
		expect(calls).toBe(1)
	})
	it('shares a pending resumed run and detaches results without callback or preparation replay', async () => {
		let calls = 0
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const node = Node.from({
			input: v.string(),
			output: v.object({ value: v.string() }),
			continuation: v.null(),
			run: async (_context, invocation) => {
				calls += 1
				expect(invocation).toEqual({ type: 'resume', input: 'original', continuation: null })
				await gate
				return { status: 'success', value: { value: 'done' } }
			},
		})
		const wait = { status: 'wait', duration: 1, continuation: null }
		const records = [
			{
				...admission('raw differs'),
				prepared: checkpoint({ status: 'success', value: 'original' }),
				returned: checkpoint(wait),
				processed: checkpoint(wait),
			},
			{ id: 'I2', run: ['E1'], scope: [], stage: { type: 'initial' }, turn: { type: 'resume', from: 'I1' } },
		]
		const history = await InvocationHistory.compile(context(node), JSON.stringify(records), 'I2')
		expect(history.prepare()).toBeNull()
		const a = history.run()
		const b = history.run()
		await Promise.resolve()
		expect(calls).toBe(1)
		expect(history.canWork()).toBe(true)
		expect(() => history.process()).toThrow('Invocation has not returned')
		release()
		const [first, second] = await Promise.all([a, b])
		expect(first).toEqual(second)
		expect(first).not.toBe(second)
		if (first === null) throw new Error('Expected result')
		Reflect.set(first, 'value', { value: 'mutation' })
		expect(history.process()).toEqual({ status: 'success', value: { value: 'done' } })
		expect(await history.run()).toBeNull()
		expect(calls).toBe(1)
	})
	it('captures resumed original input and immediate continuation before every represented full-path resolution await', async () => {
		const seen: unknown[] = []
		const node = Node.from({
			input: v.object({ title: v.string() }),
			output: v.string(),
			continuation: v.object({ phase: v.string() }),
			run: (_context, invocation) => {
				seen.push(structuredClone(invocation))
				return { status: 'success', value: invocation.input.title }
			},
		})
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const requests: unknown[] = []
		const host: HistoryContext = {
			registry: new Registry({
				backends: [
					{
						async load(request) {
							requests.push(request)
							await gate
							return { status: 'success', version: 'v1', exports: { Work: node } }
						},
					},
				],
			}),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		}
		const prepared = { status: 'success', value: { title: 'original' } }
		const processed = { status: 'wait', duration: 1, continuation: { phase: 'immediate' } }
		const records = [
			{
				...admission({ title: 'raw differs' }, 'I1', ['E/a/b']),
				prepared: checkpoint(prepared),
				returned: checkpoint({ status: 'wait', duration: 1, continuation: { phase: 'raw differs' } }),
				processed: checkpoint(processed),
			},
			{
				id: 'I2',
				run: ['E/a/b'],
				scope: [],
				stage: { type: 'initial' },
				turn: { type: 'resume', from: 'I1' },
			},
			admission({ title: 'other full path' }, 'J1', ['E-a-b']),
		]
		const compilation = InvocationHistory.compile(host, records, 'I2')
		prepared.value.title = 'caller mutated original'
		processed.continuation.phase = 'caller mutated continuation'
		release()
		const history = await compilation
		expect(requests).toEqual([{ module: 'waiting', version: 'v1' }])
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toEqual({ status: 'success', value: 'original' })
		expect(history.process()).toEqual({ status: 'success', value: 'original' })
		expect(seen).toEqual([{ type: 'resume', input: { title: 'original' }, continuation: { phase: 'immediate' } }])
		const ready = await InvocationHistory.compile(host, JSON.stringify(records), 'J1')
		expect(ready.prepare()).toEqual({ status: 'success', value: { title: 'other full path' } })
	})
})

function recordTypes() {
	const node = Node.from({
		input: v.string(),
		output: v.boolean(),
		continuation: v.null(),
		run: () => ({ status: 'wait', duration: 1, continuation: null }),
	})
	const record: InvocationRecord<typeof node> = {
		id: 'I2',
		run: ['E1'],
		scope: [],
		stage: { type: 'initial' },
		turn: { type: 'resume', from: 'I1' },
		returned: checkpoint({ status: 'success', value: true }),
		processed: checkpoint({ status: 'success', value: true }),
	}
	void record
	void node
	expectTypeOf<
		Extract<NonNullable<InvocationRecord<typeof node>['processed']>['outcome'], { status: 'wait' }>['continuation']
	>().toEqualTypeOf<null>()
	const address = {
		id: 'I2',
		run: ['E1'],
		scope: [] as const,
		stage: { type: 'initial' as const },
		turn: { type: 'resume' as const, from: 'I1' },
	}
	const interrupted: InvocationRecord<typeof node> = {
		...address,
		processed: checkpoint({
			status: 'failure',
			error: { code: 'interruption', message: 'Invocation interrupted' },
		}),
	}
	void interrupted
	const wait: InvocationRecord<typeof node> = {
		...address,
		returned: checkpoint({ status: 'wait', duration: 1, continuation: null }),
		processed: checkpoint({ status: 'wait', duration: 1, continuation: null }),
	}
	void wait
	// @ts-expect-error Resume has no own preparation checkpoint.
	const prepared: InvocationRecord<typeof node> = {
		...address,
		prepared: checkpoint({ status: 'success', value: 'copy' }),
	}
	void prepared
	// @ts-expect-error Ordinary resume processing requires a raw return.
	const noRaw: InvocationRecord<typeof node> = {
		...address,
		processed: checkpoint({ status: 'success', value: true }),
	}
	void noRaw
	// @ts-expect-error Final stages have no original continuation capability.
	const finalResume: InvocationRecord<typeof node> = { ...address, stage: { type: 'final', previous: 'I1' } }
	void finalResume
	// @ts-expect-error Initial resumes cannot duplicate the execution AST.
	const nodeCopy: InvocationRecord<typeof node> = { ...address, stage: { type: 'initial', node: reference } }
	void nodeCopy
	// @ts-expect-error Initial resumes cannot duplicate raw input.
	const inputCopy: InvocationRecord<typeof node> = { ...address, stage: { type: 'initial', input: 'copy' } }
	void inputCopy
	const wrongContinuation: InvocationRecord<typeof node> = {
		...address,
		returned: checkpoint({ status: 'wait', duration: 1, continuation: null }),
		// @ts-expect-error Processed continuation retains its exact null contract.
		processed: checkpoint({ status: 'wait', duration: 1, continuation: 'wrong' }),
	}
	void wrongContinuation
	const noContinuation = Node.from({
		input: v.string(),
		output: v.string(),
		run: () => ({ status: 'success', value: 'ok' }),
	})
	void noContinuation
	// @ts-expect-error Nodes without any selected continuation capability have no resume record.
	const unsupported: InvocationRecord<typeof noContinuation> = address
	void unsupported
	const pipeline = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('ok') })
		.step('initialWork', noContinuation, (b) => b.literal('original'))
		.step('waiting', node, (b) => b.literal('child'))
	void pipeline
	const stepResume: InvocationRecord<typeof pipeline> = {
		...address,
		stage: { type: 'step', stepId: 'waiting', previous: 'I0' },
	}
	void stepResume
	// @ts-expect-error A child continuation capability cannot grant the original initial callback resume.
	const aggregateResume: InvocationRecord<typeof pipeline> = address
	void aggregateResume
}
void recordTypes
