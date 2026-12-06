import { PipeError, v } from 'valleyed'
import { describe, expect, expectTypeOf, it } from 'vitest'

import {
	InvocationHistory,
	Node,
	Registry,
	type HistoryContext,
	type InvocationRecord,
	type JSONValue,
	type PreparationOutcome,
	type ProcessedOutcome,
	type RawOutcome,
} from '@gorchestra/nodes'

const reference = { type: 'reference', module: 'documents', export: 'Document', version: 'release-7' } as const
function admission(input: unknown = 'Draft', id = 'I1', run: readonly string[] = ['E1']) {
	return { id, run, scope: [], stage: { type: 'initial', node: { ...reference }, input }, turn: { type: 'start' } }
}
function context(node: unknown): HistoryContext {
	return {
		registry: new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'release-7', exports: { Document: node } }) }],
		}),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}
function untypedNode(run: (...args: unknown[]) => unknown, input = v.string(), output = v.string()) {
	const node: unknown = Reflect.apply(Node.from, Node, [{ input, output, run }])
	if (!(node instanceof Node)) throw new Error('Expected Node')
	return node
}
function checkpoint<T>(outcome: T) {
	return { at: 'host checkpoint', outcome }
}
function roundtrip(value: unknown): unknown {
	const parsed = v.compile(v.fromJson(v.array(v.any<unknown>())))(JSON.stringify(value))
	if (parsed instanceof PipeError) throw new Error('Invalid JSON fixture', { cause: parsed })
	return parsed
}
async function returnedHistory(run: (...args: unknown[]) => unknown) {
	const history = await InvocationHistory.compile(context(untypedNode(run)), [admission()], 'I1')
	history.prepare()
	const raw = await history.run()
	return { history, raw }
}

const executionFailure = (message: string) => ({ status: 'failure', error: { code: 'execution', message } })
const validationFailure = (boundary: string) => ({
	status: 'failure',
	error: { code: 'validation', boundary, message: 'Node validation failed' },
})

describe('Registry-backed standalone execution', () => {
	it('executes actual Document and restores every JSON checkpoint without authored Pipe/callback replay', async () => {
		let callbacks = 0
		let pipes = 0
		const contract = v.string().pipe((value) => {
			pipes += 1
			return value.trim()
		})
		const Document = Node.from({
			input: contract,
			output: contract,
			run: (_context, invocation) => {
				callbacks += 1
				return { status: 'success', value: `Release note: ${invocation.input}` }
			},
		})
		const host = context(Document)
		const resolved = await host.registry.resolve(reference)
		if (resolved.status !== 'success') throw new Error('Expected reference')
		const record = { ...admission(), stage: { type: 'initial', node: resolved.ast, input: 'Draft' } }
		const first = await InvocationHistory.compile(host, [record], 'I1')
		expect(first.canWork()).toBe(true)
		expect(first.next()).toEqual([])
		const prepared = first.prepare()
		expect(prepared).toEqual({ status: 'success', value: 'Draft' })
		expect(first.prepare()).toBeNull()
		const preparedRecord = { ...record, prepared: checkpoint(prepared) }
		const ready = await InvocationHistory.compile(host, roundtrip([preparedRecord]), 'I1')
		expect(ready.prepare()).toBeNull()
		const returned = await ready.run()
		expect(returned).toEqual({ status: 'success', value: 'Release note: Draft' })
		expect(await ready.run()).toBeNull()
		const returnedRecord = { ...preparedRecord, returned: checkpoint(returned) }
		const recovered = await ready.recompile(roundtrip([returnedRecord]))
		expect(await recovered.run()).toBeNull()
		const processed = recovered.process()
		expect(processed).toEqual({ status: 'success', value: 'Release note: Draft' })
		expect(recovered.process()).toBeNull()
		const complete = await recovered.recompile(roundtrip([{ ...returnedRecord, processed: checkpoint(processed) }]))
		expect(complete.canWork()).toBe(false)
		expect(complete.prepare()).toBeNull()
		expect(await complete.run()).toBeNull()
		expect(complete.process()).toBeNull()
		expect(complete.next()).toEqual([])
		expect(complete.next()).toEqual([])
		expect(callbacks).toBe(1)
		expect(pipes).toBe(0)
		expectTypeOf<ReturnType<typeof first.prepare>>().toEqualTypeOf<PreparationOutcome | null>()
		expectTypeOf<ReturnType<typeof first.run>>().toEqualTypeOf<Promise<RawOutcome | null>>()
		expectTypeOf<ReturnType<typeof first.process>>().toEqualTypeOf<ProcessedOutcome | null>()
	})

	it('guards phase prerequisites without execution or mutation', async () => {
		let callbacks = 0
		const history = await InvocationHistory.compile(
			context(
				Node.from({
					input: v.string(),
					output: v.string(),
					run: () => {
						callbacks += 1
						return { status: 'success', value: 'ok' }
					},
				}),
			),
			[admission()],
			'I1',
		)
		await expect(history.run()).rejects.toThrow('Invocation has not been prepared')
		expect(() => history.process()).toThrow('Invocation has not returned')
		expect(history.prepare()).toEqual({ status: 'success', value: 'Draft' })
		expect(() => history.process()).toThrow('Invocation has not returned')
		expect(callbacks).toBe(0)
		expect(await history.run()).toEqual({ status: 'success', value: 'ok' })
		expect(history.process()).toEqual({ status: 'success', value: 'ok' })
	})

	it('settles input rejection without callback, raw return or revalidation', async () => {
		let callbacks = 0
		const host = context(
			Node.from({
				input: v.string(),
				output: v.string(),
				run: () => {
					callbacks += 1
					return { status: 'success', value: 'ok' }
				},
			}),
		)
		const record = admission(42)
		const history = await InvocationHistory.compile(host, [record], 'I1')
		const prepared = history.prepare()
		expect(prepared).toEqual(validationFailure('input'))
		expect(history.canWork()).toBe(true)
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toBeNull()
		const restored = await history.recompile(roundtrip([{ ...record, prepared: checkpoint(prepared) }]))
		expect(restored.prepare()).toBeNull()
		expect(await restored.run()).toBeNull()
		expect(restored.process()).toEqual(prepared)
		expect(restored.process()).toBeNull()
		expect(callbacks).toBe(0)
	})

	it.each([null, undefined, 'success', {}, { status: 'other' }])(
		'replaces unsupported outer return %j with safe raw Failure',
		async (outcome) => {
			const { history, raw } = await returnedHistory(() => outcome)
			expect(raw).toEqual(executionFailure('Node returned an unsupported outcome'))
			expect(history.process()).toEqual(raw)
		},
	)

	it.each([
		() => {
			throw new Error('private token')
		},
		() => Promise.reject(new Error('private rejection')),
	])('contains callback throws/rejections without diagnostics', async (run) => {
		const { history, raw } = await returnedHistory(run)
		expect(raw).toEqual(executionFailure('Node run failed'))
		expect(history.process()).toEqual(raw)
	})

	it('retains recognized malformed fields for processing and rejects absent/invalid output there', async () => {
		for (const raw of [{ status: 'success' }, { status: 'success', value: 42 }]) {
			const { history, raw: returned } = await returnedHistory(() => raw)
			expect(returned).toEqual(raw)
			expect(history.process()).toEqual(validationFailure('output'))
		}
	})

	it.each([{}, { code: 'secret', message: 'bad' }, { code: 'execution' }, null])(
		'rejects malformed Failure payload %j at processing',
		async (error) => {
			const { history, raw } = await returnedHistory(() => ({ status: 'failure', error }))
			expect(raw).toEqual({ status: 'failure', error })
			expect(history.process()).toEqual(executionFailure('Node returned an invalid failure payload'))
		},
	)

	it('accepts native framework Failure and rejects undeclared error/suspension capabilities', async () => {
		const failure = { status: 'failure', error: { code: 'binding', message: 'safe failure' } }
		const { history } = await returnedHistory(() => failure)
		expect(history.process()).toEqual(failure)
		for (const raw of [
			{ status: 'error', error: 'denied' },
			{ status: 'wait', duration: 1, continuation: null },
			{ status: 'callChildren', children: [], continuation: null },
		]) {
			const result = await returnedHistory(() => raw)
			expect(result.raw).toEqual(raw)
			expect(result.history.process()).toEqual(executionFailure('Node returned an unsupported outcome'))
		}
	})

	it('validates/defaults original domain error independently', async () => {
		const error = v.define<{ reason?: string }, { reason?: string }>(() => ({}), {
			schema: () => ({
				type: 'object',
				properties: { reason: { type: 'string', default: 'denied' } },
				additionalProperties: false,
			}),
		})
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			error,
			run: () => ({ status: 'error', error: {} }),
		})
		const history = await InvocationHistory.compile(context(node), [admission()], 'I1')
		history.prepare()
		expect(await history.run()).toEqual({ status: 'error', error: {} })
		expect(history.process()).toEqual({ status: 'error', error: { reason: 'denied' } })
		const malformed = Node.from({
			input: v.string(),
			output: v.string(),
			error: v.string(),
			run: () => ({ status: 'error', error: 'wrong' }),
		})
		const record = {
			...admission(),
			prepared: checkpoint({ status: 'success', value: 'Draft' }),
			returned: checkpoint({ status: 'error', error: 42 }),
		}
		const restored = await InvocationHistory.compile(context(malformed), [record], 'I1')
		expect(restored.process()).toEqual(validationFailure('error'))
	})

	it('shares one pending local run and gives joined callers independent copies', async () => {
		let executions = 0
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const node = Node.from({
			input: v.string(),
			output: v.object({ title: v.string() }),
			run: async () => {
				executions += 1
				await gate
				return { status: 'success', value: { title: 'Draft' } }
			},
		})
		const history = await InvocationHistory.compile(context(node), [admission()], 'I1')
		history.prepare()
		const a = history.run()
		const b = history.run()
		await Promise.resolve()
		expect(executions).toBe(1)
		expect(history.canWork()).toBe(true)
		expect(() => history.process()).toThrow('Invocation has not returned')
		release()
		const [first, second] = await Promise.all([a, b])
		expect(first).toEqual(second)
		expect(first).not.toBe(second)
		if (first?.status !== 'success') throw new Error('Expected success')
		Reflect.set(first, 'value', { title: 'tampered' })
		expect(second).toEqual({ status: 'success', value: { title: 'Draft' } })
		expect(history.process()).toEqual(second)
		expect(await history.run()).toBeNull()
		expect(executions).toBe(1)
	})
})

describe('Standalone restoration and isolation', () => {
	it('preserves enabled wait raw evidence and processes restored continuation without callback replay', async () => {
		let callbacks = 0
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => {
				callbacks += 1
				return { status: 'wait', duration: 1, continuation: null }
			},
		})
		const host = context(node)
		const history = await InvocationHistory.compile(host, [admission()], 'I1')
		history.prepare()
		expect(await history.run()).toEqual({ status: 'wait', duration: 1, continuation: null })
		expect(history.process()).toEqual({ status: 'wait', duration: 1, continuation: null })
		expect(history.process()).toBeNull()
		expect(await history.run()).toBeNull()
		expect(history.canWork()).toBe(false)
		const restored = await history.recompile(
			roundtrip([
				{
					...admission(),
					prepared: checkpoint({ status: 'success', value: 'Draft' }),
					returned: checkpoint({ status: 'wait', duration: 1, continuation: null }),
				},
			]),
		)
		expect(await restored.run()).toBeNull()
		expect(restored.process()).toEqual({ status: 'wait', duration: 1, continuation: null })
		expect(restored.next()).toEqual([
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: [],
				stage: { type: 'initial' },
				turn: { type: 'resume', from: 'I1' },
			},
		])
		expect(callbacks).toBe(1)
	})
	it('contains real recursive Ajv exceptions on forged cyclic payloads at the owning boundary', async () => {
		const recursive = v.define<JSONValue, JSONValue>(() => ({}), {
			schema: () => ({ type: 'object', properties: { next: { $ref: '#' } } }),
		})
		const cyclic: { next?: unknown } = {}
		cyclic.next = cyclic
		let calls = 0
		const preparationNode = Node.from({
			input: recursive,
			output: v.string(),
			run: () => {
				calls += 1
				return { status: 'success', value: '' }
			},
		})
		const failed = await InvocationHistory.compile(context(preparationNode), [admission(cyclic)], 'I1')
		expect(failed.prepare()).toEqual(executionFailure('Node preparation failed'))
		expect(await failed.run()).toBeNull()
		expect(failed.process()).toEqual(executionFailure('Node preparation failed'))
		expect(calls).toBe(0)
		const processingNode: unknown = Reflect.apply(Node.from, Node, [
			{ input: v.string(), output: recursive, run: () => ({ status: 'success', value: cyclic }) },
		])
		const history = await InvocationHistory.compile(context(processingNode), [admission()], 'I1')
		history.prepare()
		const raw = await history.run()
		expect(raw).toEqual(executionFailure('Node run failed'))
		expect(history.process()).toEqual(executionFailure('Node run failed'))
		expect(history.process()).toBeNull()
		const restored = await InvocationHistory.compile(
			context(processingNode),
			[
				{
					...admission(),
					prepared: checkpoint({ status: 'success', value: 'Draft' }),
					returned: checkpoint({ status: 'success', value: cyclic }),
				},
			],
			'I1',
		)
		expect(restored.process()).toEqual(executionFailure('Node processing failed'))
		expect(cyclic.next).toBe(cyclic)
	})

	it('restores completed payload evidence without running producer validators', async () => {
		const seen: unknown[] = []
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_runtime, invocation) => {
				seen.push(invocation.input)
				return { status: 'success', value: 'ok' }
			},
		})
		const host = context(node)
		const record = { ...admission(), prepared: checkpoint({ status: 'success', value: 42 }) }
		const ready = await InvocationHistory.compile(host, [record], 'I1')
		expect(ready.prepare()).toBeNull()
		expect(await ready.run()).toEqual({ status: 'success', value: 'ok' })
		expect(seen).toEqual([42])
		const complete = await ready.recompile([
			{
				...record,
				returned: checkpoint({ status: 'success', value: 43 }),
				processed: checkpoint({ status: 'success', value: 44 }),
			},
		])
		expect(complete.prepare()).toBeNull()
		expect(await complete.run()).toBeNull()
		expect(complete.process()).toBeNull()
		expect(complete.next()).toEqual([])
		expect(seen).toEqual([42])
	})
	it('preserves raw evidence and defaults only detached preparation/processing values', async () => {
		let pipes = 0
		const contract = v.define<{ title?: string }, { title?: string }>(
			() => {
				pipes += 1
				return {}
			},
			{
				schema: () => ({
					type: 'object',
					properties: { title: { type: 'string', default: 'Draft' } },
					additionalProperties: false,
				}),
			},
		)
		const authored = { status: 'success' as const, value: {} }
		const seen: unknown[] = []
		const node = Node.from({
			input: contract,
			output: contract,
			run: (_context, invocation) => {
				seen.push(structuredClone(invocation.input))
				invocation.input.title = 'author mutation'
				return authored
			},
		})
		const rawInput = {}
		const record = admission(rawInput)
		const host = context(node)
		const history = await InvocationHistory.compile(host, [record], 'I1')
		Reflect.set(rawInput, 'title', 'host mutation')
		const prepared = history.prepare()
		expect(prepared).toEqual({ status: 'success', value: { title: 'Draft' } })
		if (prepared?.status !== 'success' || typeof prepared.value !== 'object' || prepared.value === null)
			throw new Error('Expected preparation')
		Reflect.set(prepared.value, 'title', 'caller mutation')
		const raw = await history.run()
		expect(seen).toEqual([{ title: 'Draft' }])
		expect(raw).toEqual(authored)
		Reflect.set(authored.value, 'title', 'late author mutation')
		if (raw?.status !== 'success') throw new Error('Expected raw outcome')
		Reflect.set(raw, 'value', { title: 'raw caller mutation' })
		const processed = history.process()
		expect(processed).toEqual({ status: 'success', value: { title: 'Draft' } })
		expect(pipes).toBe(0)
		const restored = await history.recompile([
			{
				...admission({}),
				prepared: checkpoint({ status: 'success', value: { title: 'checkpoint input' } }),
				returned: checkpoint({ status: 'success', value: {} }),
			},
		])
		expect(await restored.run()).toBeNull()
		expect(restored.process()).toEqual({ status: 'success', value: { title: 'Draft' } })
		expect(pipes).toBe(0)
	})

	it('retains whole-value absence through JSON and never substitutes null or whole-root defaults', async () => {
		const absent = v.define<string, string>(() => '', { schema: () => ({}) })
		const rootDefault = v.define<string, string>(() => '', {
			schema: () => ({ type: 'string', default: 'whole default' }),
		})
		let calls = 0
		const node: unknown = Reflect.apply(Node.from, Node, [
			{
				output: absent,
				run: (_context: unknown, invocation: unknown) => {
					calls += 1
					expect(invocation).toEqual({ type: 'start' })
					return { status: 'success' }
				},
			},
		])
		const host = context(node)
		const record = { ...admission(), stage: { type: 'initial', node: reference } }
		const history = await InvocationHistory.compile(host, roundtrip([record]), 'I1')
		expect(history.prepare()).toEqual({ status: 'success', value: undefined })
		const ready = await history.recompile(roundtrip([{ ...record, prepared: checkpoint({ status: 'success' }) }]))
		expect(await ready.run()).toEqual({ status: 'success' })
		expect(ready.process()).toEqual({ status: 'success', value: undefined })
		const complete = await ready.recompile(
			JSON.stringify([
				{
					...record,
					prepared: checkpoint({ status: 'success' }),
					returned: checkpoint({ status: 'success' }),
					processed: checkpoint({ status: 'success' }),
				},
			]),
		)
		expect(complete.process()).toBeNull()
		expect(await complete.run()).toBeNull()
		expect(calls).toBe(1)
		expect(() =>
			Node.from({ input: rootDefault, output: v.string(), run: () => ({ status: 'success', value: '' }) }),
		).toThrow(TypeError)
		let declaredCalls = 0
		const declared = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				declaredCalls += 1
				return { status: 'success', value: '' }
			},
		})
		for (const inputNode of [
			declared,
			Node.from({ input: absent, output: v.string(), run: () => ({ status: 'success', value: '' }) }),
		])
			await expect(InvocationHistory.compile(context(inputNode), roundtrip([record]), 'I1')).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		const rejectsAbsence = await InvocationHistory.compile(context(declared), roundtrip([admission(null)]), 'I1')
		expect(rejectsAbsence.prepare()).toEqual(validationFailure('input'))
		expect(await rejectsAbsence.run()).toBeNull()
		expect(declaredCalls).toBe(0)
		const rejectsAll = v.define<string, string>(() => '', { schema: () => ({ not: {} }) })
		const rejectingNode = Node.from({
			input: rejectsAll,
			output: v.string(),
			run: () => ({ status: 'success', value: '' }),
		})
		const rejectingHistory = await InvocationHistory.compile(context(rejectingNode), [admission()], 'I1')
		expect(rejectingHistory.prepare()).toEqual(validationFailure('input'))
		expect(await rejectingHistory.run()).toBeNull()
	})

	it('projects context to detached child lookup and fixed read-only limits only', async () => {
		const child = { status: 'success' as const, value: { title: 'child' } }
		const seen: unknown[] = []
		const ids: string[] = []
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			run: async (runtime, invocation) => {
				seen.push(Object.keys(runtime).sort(), runtime.limits, invocation)
				expect(Object.isFrozen(runtime)).toBe(true)
				expect(Object.isFrozen(runtime.limits)).toBe(true)
				expect(Reflect.set(runtime.limits, 'maxChildrenPerCall', 99)).toBe(false)
				const result = await runtime.getChildResult('local-child')
				if (result.status !== 'success' || typeof result.value !== 'object' || result.value === null)
					throw new Error('Expected child')
				Reflect.set(result.value, 'title', 'callback mutation')
				return { status: 'success', value: invocation.input }
			},
		})
		const host = {
			...context(node),
			storage: 'private storage',
			registrySecret: 'private Registry',
			limits: { maxChildrenPerCall: 500 },
			getChildResult(id: string) {
				ids.push(id)
				return Promise.resolve(child)
			},
		}
		const history = await InvocationHistory.compile(host, [admission()], 'I1')
		history.prepare()
		expect(await history.run()).toEqual({ status: 'success', value: 'Draft' })
		expect(ids).toEqual(['local-child'])
		expect(child.value.title).toBe('child')
		expect(seen).toEqual([
			['getChildResult', 'limits'],
			{ maxChildrenPerCall: 10, maxPayloadBytes: 1_048_576 },
			{ type: 'start', input: 'Draft' },
		])
	})

	it('snapshots every input and saved AST before backend await', async () => {
		let release!: () => void
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => ({ status: 'success', value: invocation.input }),
		})
		const requests: unknown[] = []
		const host = {
			...context(node),
			registry: new Registry({
				backends: [
					{
						async load(request) {
							requests.push(request)
							await gate
							return { status: 'success', version: 'release-7', exports: { Document: node } }
						},
					},
				],
			}),
		}
		const record = admission()
		const records = [record]
		const compilation = InvocationHistory.compile(host, records, 'I1')
		record.stage.input = 'changed during await'
		Reflect.set(record.stage.node, 'export', 'Changed')
		records.push(admission('added', 'I2', ['E2']))
		release()
		const history = await compilation
		expect(requests).toEqual([{ module: 'documents', version: 'release-7' }])
		expect(history.prepare()).toEqual({ status: 'success', value: 'Draft' })
		expect(await history.run()).toEqual({ status: 'success', value: 'Draft' })
	})

	it('resolves all complete run paths and selects by target independently of order', async () => {
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => ({ status: 'success', value: invocation.input }),
		})
		const host = context(node)
		const records = [
			admission('slash', 'I1', ['E/a/b']),
			admission('segments', 'I2', ['E-a-b']),
			admission('other root', 'I3', ['other/b']),
		]
		for (const record of records) {
			const history = await InvocationHistory.compile(host, [...records].reverse(), record.id)
			expect(history.prepare()).toEqual({ status: 'success', value: record.stage.input })
			expect(await history.run()).toEqual({ status: 'success', value: record.stage.input })
			expect(history.process()).toEqual({ status: 'success', value: record.stage.input })
		}
		await expect(
			InvocationHistory.compile(
				host,
				[...records, admission('invalid', 'I4', ['E4'])].map((record) =>
					record.id === 'I4'
						? { ...record, stage: { ...record.stage, node: { ...reference, export: 'Missing' } } }
						: record,
				),
				'I1',
			),
		).rejects.toThrow('Node definition resolution failed')
	})

	it('recompile uses fresh external records without merging local work or pending Promise', async () => {
		let calls = 0
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => {
				calls += 1
				return { status: 'success', value: invocation.input }
			},
		})
		const host = context(node)
		const history = await InvocationHistory.compile(host, [admission()], 'I1')
		history.prepare()
		const local = history.run()
		const fresh = await history.recompile([admission('fresh')])
		await expect(fresh.run()).rejects.toThrow('Invocation has not been prepared')
		expect(fresh.prepare()).toEqual({ status: 'success', value: 'fresh' })
		expect(await fresh.run()).toEqual({ status: 'success', value: 'fresh' })
		expect(await local).toEqual({ status: 'success', value: 'Draft' })
		expect(history.process()).toEqual({ status: 'success', value: 'Draft' })
		expect(calls).toBe(2)
	})

	it('rejects malformed histories before definition lookup without exposing payload diagnostics', async () => {
		let loads = 0
		const host = {
			...context(undefined),
			registry: new Registry({
				backends: [
					{
						load: () => {
							loads += 1
							return { status: 'not-found' }
						},
					},
				],
			}),
		}
		const record = admission('private payload')
		for (const records of [
			null,
			'{}',
			'{broken',
			{},
			[],
			[null],
			[{ ...record, id: ' ' }],
			[{ ...record, run: [] }],
			[{ ...record, run: [' '] }],
			[{ ...record, scope: ['nested'] }],
			[{ ...record, stage: { type: 'final' } }],
			[{ ...record, turn: { type: 'resume', from: 'I0' } }],
			[{ ...record, unknown: 'secret' }],
			[{ ...record, stage: { ...record.stage, node: { ...reference, selector: 'moving' } } }],
			[{ ...record, prepared: { at: 5, outcome: { status: 'success', value: 'Draft' } } }],
			[record, record],
			[record, { ...record, id: 'I2' }],
		]) {
			await expect(InvocationHistory.compile(host, records, 'I1')).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		}
		await expect(InvocationHistory.compile(host, [record], 'missing')).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
		expect(loads).toBe(0)
	})

	it('rejects incompatible cumulative checkpoints and preserves valid preparation/interruption exceptions', async () => {
		const host = context(
			Node.from({ input: v.string(), output: v.string(), run: () => ({ status: 'success', value: 'ok' }) }),
		)
		const prepared = checkpoint({ status: 'success', value: 'Draft' })
		const failed = checkpoint(validationFailure('input'))
		const returned = checkpoint({ status: 'success', value: 'ok' })
		const processed = checkpoint({ status: 'success', value: 'ok' })
		const interruption = checkpoint({
			status: 'failure',
			error: { code: 'interruption', message: 'Invocation interrupted' },
		})
		for (const checkpoints of [
			{ returned },
			{ processed },
			{ prepared, processed },
			{ prepared: failed, returned },
			{ prepared: failed, processed },
			{ prepared: failed, processed: checkpoint(executionFailure('other')) },
			{ prepared, returned, processed: checkpoint({ status: 'error', error: 'bad' }) },
			{ prepared, returned, processed: interruption },
		]) {
			await expect(InvocationHistory.compile(host, [{ ...admission(), ...checkpoints }], 'I1')).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		}
		for (const checkpoints of [
			{ processed: interruption },
			{ prepared, processed: interruption },
			{ prepared: failed, processed: failed },
		]) {
			const history = await InvocationHistory.compile(host, roundtrip([{ ...admission(), ...checkpoints }]), 'I1')
			expect(history.prepare()).toBeNull()
			expect(await history.run()).toBeNull()
			expect(history.process()).toBeNull()
			expect(history.next()).toEqual([])
		}
	})

	it('distinguishes Registry resolution Error cause from invalid history', async () => {
		const host = {
			...context(undefined),
			registry: new Registry({
				backends: [{ load: () => ({ status: 'failure', error: 'Safe backend failure' }) }],
			}),
		}
		let error: unknown
		try {
			await InvocationHistory.compile(host, [admission()], 'I1')
		} catch (caught) {
			error = caught
		}
		expect(error).toBeInstanceOf(Error)
		expect(error).not.toBeInstanceOf(TypeError)
		if (!(error instanceof Error)) throw new Error('Expected resolution Error')
		expect(error.message).toBe('Node definition resolution failed')
		expect(error.cause).toEqual({ code: 'resolution', message: 'Safe backend failure' })
		const missing = await host.registry.resolve({ ...reference, module: 'missing' })
		expect(missing.status).toBe('failure')
	})
})

function checkpointTypes() {
	const initial = {
		...admission(),
		scope: [] as const,
		stage: { type: 'initial' as const, node: reference, input: 'Draft' },
		turn: { type: 'start' as const },
	}
	const valid: InvocationRecord = initial
	void valid
	// @ts-expect-error Returned requires successful preparation.
	const returned: InvocationRecord = { ...initial, returned: checkpoint({ status: 'success' as const, value: 'ok' }) }
	void returned
	// @ts-expect-error Resume cannot duplicate initial admission payloads.
	const resume: InvocationRecord = { ...initial, turn: { type: 'resume', from: 'I0' } }
	void resume
}
void checkpointTypes
