import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import { Binding, Node, Registry, InvocationHistory, type DeepReadonly, type HistoryContext } from '@gorchestra/nodes'

import { nodeDefinition } from '../node'

function checkpoint<T>(outcome: T) {
	return { at: 'binding checkpoint', outcome }
}

function host(node: unknown, loads: string[]): HistoryContext {
	return {
		registry: new Registry({
			backends: [
				{
					load: (request) => {
						loads.push(request.module)
						return { status: 'success', version: 'v1', exports: { Pipeline: node } }
					},
				},
			],
		}),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}

async function drive(node: unknown, input: { value: unknown } | undefined = undefined) {
	const loads: string[] = []
	const records: Record<string, unknown>[] = [
		{
			id: 'I1',
			run: ['E1'],
			scope: [],
			stage: {
				type: 'initial',
				node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
				...(input === undefined ? {} : { input: input.value }),
			},
			turn: { type: 'start' },
		},
	]
	let current = 'I1'
	for (;;) {
		const record = records.find((r) => r['id'] === current)!
		let history = await InvocationHistory.compile(host(node, loads), JSON.stringify(records), current)
		const prepared = history.prepare()
		if (prepared === null) expect(record['turn']).toMatchObject({ type: 'resume' })
		else record['prepared'] = checkpoint(prepared)
		history = await InvocationHistory.compile(host(node, loads), JSON.stringify(records), current)
		expect(history.prepare()).toBeNull()
		const returned = await history.run()
		if (returned !== null) record['returned'] = checkpoint(returned)
		history = await history.recompile(JSON.stringify(records))
		expect(await history.run()).toBeNull()
		const processed = history.process()
		expect(processed).not.toBeNull()
		record['processed'] = checkpoint(processed)
		history = await InvocationHistory.compile(host(node, loads), JSON.stringify(records), current)
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toBeNull()
		expect(history.process()).toBeNull()
		const loadCount = loads.length
		const next = history.next()
		expect(history.next()).toEqual(next)
		expect(loads).toHaveLength(loadCount)
		if (next.length === 0) return { records, processed, loads }
		expect(next).toHaveLength(1)
		const instruction = next[0]!
		current = `I${records.length + 1}`
		records.push({
			id: current,
			run: instruction.run,
			scope: instruction.scope,
			stage: instruction.stage,
			turn: instruction.turn,
		})
	}
}

it('assembles input and recursive final values through actual code-reference checkpoints', async () => {
	let calculations = 0
	class Length extends Binding<number, { input: string }> {
		override getValue(a: DeepReadonly<{ input: string }>): number {
			calculations += 1
			return a.input.length
		}
	}
	const child = Node.from({
		input: v.object({ document: v.string() }),
		output: v.boolean(),
		run: (_ctx, i) => ({ status: 'success', value: i.input.document === 'Draft' }),
	})
	const output = v.object({
		approved: v.boolean(),
		values: v.define<[string, number], [string, number]>(() => ['', 0], {
			schema: () => ({
				type: 'array',
				prefixItems: [{ type: 'string' }, { type: 'number' }],
				minItems: 2,
				maxItems: 2,
				items: { not: {} },
			}),
		}),
		nested: v.object({ document: v.string() }),
	})
	const pipeline = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(false) })
		.step('review', child, (b) => b.object({ document: b.input() }))
		.returns(output, (b) =>
			b.object({
				approved: b.step('review', 'output'),
				values: b.array([b.input(), new Length()]),
				nested: b.object({ document: b.step('review', 'input', ['document']) }),
			}),
		)
	const spy = vi.spyOn(nodeDefinition(child).input, 'validate')
	try {
		const result = await drive(pipeline, { value: 'Draft' })
		expect(result.processed).toEqual({
			status: 'success',
			value: { approved: true, values: ['Draft', 5], nested: { document: 'Draft' } },
		})
		expect(calculations).toBe(1)
		expect(spy).toHaveBeenCalledTimes(1)
	} finally {
		vi.restoreAllMocks()
	}
})

it('retains member containers and opaque literals without cloning or freezing custom instances', async () => {
	class Custom extends Binding<string> {
		override getValue(): string {
			return 'Original'
		}
	}
	const custom = new Custom()
	const fields = { ['__proto__']: custom }
	const items: Binding<string>[] = [custom]
	const output = v.define<
		{ data: Record<string, string>; items: string[]; opaque: { bind: string } },
		{ data: Record<string, string>; items: string[]; opaque: { bind: string } }
	>(() => ({ data: {}, items: [], opaque: { bind: '' } }), { schema: () => ({ type: 'object' }) })
	const pipeline = Node.sequence({
		output,
		returns: (b) =>
			b.object({ data: b.object(fields), items: b.array(items), opaque: b.literal({ bind: 'input' }) }),
	})
	fields['__proto__'] = Binding.literal('Changed')
	items.splice(0, 1, Binding.literal('Changed'))
	expect((await drive(pipeline)).processed).toEqual({
		status: 'success',
		value: { data: { ['__proto__']: 'Original' }, items: ['Original'], opaque: { bind: 'input' } },
	})
	expect(Object.isFrozen(custom)).toBe(false)
})

it('isolates member results from receiving defaults and repeated composite evaluations', async () => {
	const retained: { title?: string } = {}
	class Custom extends Binding<{ title?: string }> {
		override getValue(): { title?: string } {
			return retained
		}
	}
	const payload = v.define<
		{ data: { title?: string }; list: { title?: string }[] },
		{ data: { title?: string }; list: { title?: string }[] }
	>(() => ({ data: {}, list: [] }), {
		schema: () => ({
			type: 'object',
			properties: {
				data: { type: 'object', properties: { title: { type: 'string', default: 'Default' } } },
				list: {
					type: 'array',
					items: { type: 'object', properties: { title: { type: 'string', default: 'Default' } } },
				},
			},
		}),
	})
	const custom = new Custom()
	const pipeline = Node.sequence({
		output: payload,
		returns: (b) => b.object({ data: custom, list: b.array([custom]) }),
	})
	for (let i = 0; i < 2; i += 1) {
		const result = await drive(pipeline)
		expect(result.processed).toEqual({
			status: 'success',
			value: { data: { title: 'Default' }, list: [{ title: 'Default' }] },
		})
		expect(result.records.at(-1)?.['returned']).toEqual(
			checkpoint({ status: 'success', value: { data: {}, list: [{}] } }),
		)
		expect(retained).toEqual({})
	}
})

it('fails invalid members before input/final validation and keeps assembled schema failures distinct', async () => {
	const invalid: readonly (() => unknown)[] = [
		() => undefined,
		() => Promise.resolve('value'),
		() => {
			throw new Error('private')
		},
	]
	let runs = 0
	const child = Node.from({
		input: v.object({ value: v.string() }),
		output: v.boolean(),
		run: () => {
			runs += 1
			return { status: 'success', value: true }
		},
	})
	const base = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(false) })
	for (const compute of invalid) {
		class Custom extends Binding<unknown> {
			override getValue(): unknown {
				return compute()
			}
		}
		const member = new Custom() as Binding<string>
		const spy = vi.spyOn(nodeDefinition(child).input, 'validate')
		try {
			expect((await drive(base.step('work', child, (b) => b.object({ value: member })))).processed).toEqual({
				status: 'failure',
				error: { code: 'binding', message: 'Binding evaluation failed' },
			})
			expect(spy).not.toHaveBeenCalled()
		} finally {
			vi.restoreAllMocks()
		}
		expect((await drive(base.returns(v.array(v.string()), (b) => b.array([member])))).processed).toEqual({
			status: 'failure',
			error: { code: 'binding', message: 'Binding evaluation failed' },
		})
	}
	expect(runs).toBe(0)
	const wrong = base.returns(
		v.object({ value: v.string() }),
		(b) =>
			b.object({ value: b.literal(1) }) as unknown as Binding<{ value: string }, { steps: Record<never, never> }>,
	)
	expect((await drive(wrong)).processed).toEqual({
		status: 'failure',
		error: { code: 'validation', boundary: 'output', message: 'Node validation failed' },
	})
})

it('assembles nested entry and public summaries and supports empty composites', async () => {
	const leaf = Node.from({
		input: v.object({ document: v.string() }),
		output: v.string(),
		run: (_ctx, i) => ({ status: 'success', value: i.input.document }),
	})
	const nested = Node.sequence({
		input: v.string(),
		output: v.object({ value: v.string() }),
		returns: (b) => b.object({ value: b.input() }),
	})
		.step('local', leaf, (b) => b.object({ document: b.input() }))
		.returns(v.object({ value: v.string() }), (b) => b.object({ value: b.step('local', 'output') }))
	const outer = Node.sequence({
		input: v.object({ document: v.string() }),
		output: v.array(v.object({ value: v.string() })),
		returns: (b) => b.array([]),
	})
		.step('nested', nested, (b) => b.input(['document']))
		.returns(v.array(v.object({ value: v.string() })), (b) => b.array([b.step('nested', 'output')]))
	expect((await drive(outer, { value: { document: 'Nested' } })).processed).toEqual({
		status: 'success',
		value: [{ value: 'Nested' }],
	})
	const emptyObject = Node.sequence({ output: v.object({}), returns: (b) => b.object({}) })
	const emptyArray = Node.sequence({ output: v.array(v.string()), returns: (b) => b.array([]) })
	expect((await drive(emptyObject)).processed).toEqual({ status: 'success', value: {} })
	expect((await drive(emptyArray)).processed).toEqual({ status: 'success', value: [] })
})

it('fails a missing selector nested inside assembly without evaluating the target', async () => {
	const input = v.define<{ value?: string }, { value?: string }>(() => ({}), {
		schema: () => ({ type: 'object', properties: { value: { type: 'string' } } }),
	})
	let calls = 0
	const target = Node.from({
		input: v.object({ value: v.string() }),
		output: v.boolean(),
		run: () => {
			calls += 1
			return { status: 'success', value: true }
		},
	})
	const pipeline = Node.sequence({ input, output: v.boolean(), returns: (b) => b.literal(false) }).step(
		'target',
		target,
		(b) => b.object({ value: b.input(['value']) }),
	)
	expect((await drive(pipeline, { value: {} })).processed).toEqual({
		status: 'failure',
		error: { code: 'binding', message: 'Binding evaluation failed' },
	})
	expect(calls).toBe(0)
})
