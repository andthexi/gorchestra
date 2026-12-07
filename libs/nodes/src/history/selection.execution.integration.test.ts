import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import {
	Node,
	Registry,
	InvocationHistory,
	type Binding,
	type BindingFactory,
	type HistoryContext,
	type JSONValue,
} from '@gorchestra/nodes'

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

it('selects saved root input and successful prior channels through real code-reference checkpoints', async () => {
	const calls: unknown[] = []
	const child = Node.from({
		input: v.string(),
		output: v.object({ approved: v.boolean() }),
		run: (_ctx, i) => {
			calls.push(i.input)
			return { status: 'success', value: { approved: i.input === 'Draft' } }
		},
	})
	const echo = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_ctx, i) => {
			calls.push(i.input)
			return { status: 'success', value: i.input }
		},
	})
	const pipeline = Node.sequence({
		input: v.object({ title: v.string() }),
		output: v.boolean(),
		returns: (b) => b.literal(false),
	})
		.step('review', child, (b) => b.input(['title']))
		.step('echo', echo, (b) => b.step('review', 'input'))
		.returns(v.boolean(), (b) => b.step('review', 'output', ['approved']))
	const inputSpy = vi.spyOn(nodeDefinition(child).input, 'validate')
	try {
		const result = await drive(pipeline, { value: { title: 'Draft' } })
		expect(result.processed).toEqual({ status: 'success', value: true })
		expect(calls).toEqual(['Draft', 'Draft'])
		expect(inputSpy).toHaveBeenCalledTimes(1)
	} finally {
		vi.restoreAllMocks()
	}
})

it('selects nested entry in the caller and final values in each local scope', async () => {
	const leaf = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_ctx, i) => ({ status: 'success', value: i.input }),
	})
	const nested = Node.sequence({
		input: v.object({ title: v.string() }),
		output: v.string(),
		returns: (b) => b.input(['title']),
	})
		.step('local', leaf, (b) => b.input(['title']))
		.returns(v.string(), (b) => b.step('local', 'output'))
	const outer = Node.sequence({
		input: v.object({ child: v.object({ title: v.string() }) }),
		output: v.string(),
		returns: (b) => b.literal('initial'),
	})
		.step('nested', nested, (b) => b.input(['child']))
		.returns(v.string(), (b) => b.step('nested', 'output'))
	expect((await drive(outer, { value: { child: { title: 'Local' } } })).processed).toEqual({
		status: 'success',
		value: 'Local',
	})
})

it('classifies missing own selections before the receiver and keeps schema rejection distinct', async () => {
	let runs = 0
	const child = Node.from({
		input: v.string(),
		output: v.boolean(),
		run: () => {
			runs += 1
			return { status: 'success', value: true }
		},
	})
	const input = v.define<Record<string, JSONValue>, Record<string, JSONValue>>(() => ({}), {
		schema: () => ({ type: 'object' }),
	})
	for (const [value, path] of [
		[{ items: [] }, ['items', 0]],
		[{ items: ['one'] }, ['items', -2]],
		[{ optional: {} }, ['optional', 'missing']],
		[{ dict: {} }, ['dict', 'missing']],
		[{ nullable: null }, ['nullable', 'key']],
		[{ items: ['one'] }, ['items', '0']],
		[{ title: 'word' }, ['title', 0]],
		[{}, ['toString']],
	] as const) {
		const selected = (
			b: BindingFactory<{ input: Record<string, JSONValue>; steps: Record<never, never> }>,
		): Binding<string, { input: Record<string, JSONValue>; steps: Record<never, never> }> =>
			Reflect.apply(b.input.bind(b), b, [path]) as Binding<
				string,
				{ input: Record<string, JSONValue>; steps: Record<never, never> }
			>
		const pipeline = Node.sequence({ input, output: v.boolean(), returns: (b) => b.literal(false) }).step(
			'work',
			child,
			selected,
		)
		const spy = vi.spyOn(nodeDefinition(child).input, 'validate')
		try {
			expect((await drive(pipeline, { value })).processed).toEqual({
				status: 'failure',
				error: { code: 'binding', message: 'Binding evaluation failed' },
			})
			expect(spy).not.toHaveBeenCalled()
		} finally {
			vi.restoreAllMocks()
		}
	}
	expect(runs).toBe(0)
	const wrong = Node.sequence({
		input: v.object({ number: v.number() }),
		output: v.boolean(),
		returns: (b) => b.literal(false),
	}).step(
		'work',
		child,
		(b) =>
			b.input(['number']) as unknown as Binding<
				string,
				{ input: { number: number }; steps: Record<never, never> }
			>,
	)
	expect((await drive(wrong, { value: { number: 1 } })).processed).toEqual({
		status: 'failure',
		error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
	})
})

it('retains copied selector paths, safe own __proto__ data and negative array indexing', async () => {
	const path: ['items', -1] = ['items', -1]
	const pipeline = Node.sequence({
		input: v.object({ items: v.array(v.string()) }),
		output: v.string(),
		returns: (b) => b.input(path),
	})
	Reflect.set(path, 1, 0)
	expect((await drive(pipeline, { value: { items: ['first', 'last'] } })).processed).toEqual({
		status: 'success',
		value: 'last',
	})
	const ownContract = v.define<Record<string, string>, Record<string, string>>(() => ({}), {
		schema: () => ({ type: 'object', additionalProperties: { type: 'string' } }),
	})
	const own = Node.sequence({ input: ownContract, output: v.string(), returns: (b) => b.input(['__proto__']) })
	expect((await drive(own, { value: { ['__proto__']: 'Own' } })).processed).toEqual({
		status: 'success',
		value: 'Own',
	})
})

it('uses typed optional and dynamic dictionary selections with runtime missing-value failure', async () => {
	const optional = v.define<{ note?: { title: string } }, { note?: { title: string } }>(() => ({}), {
		schema: () => ({
			type: 'object',
			properties: { note: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
		}),
	})
	const pipeline = Node.sequence({ input: optional, output: v.string(), returns: (b) => b.input(['note', 'title']) })
	expect((await drive(pipeline, { value: { note: { title: 'Present' } } })).processed).toEqual({
		status: 'success',
		value: 'Present',
	})
	expect((await drive(pipeline, { value: {} })).processed).toEqual({
		status: 'failure',
		error: { code: 'binding', message: 'Binding evaluation failed' },
	})
	const dictionary = v.define<Record<string, string>, Record<string, string>>(() => ({}), {
		schema: () => ({ type: 'object', additionalProperties: { type: 'string' } }),
	})
	const key: string = 'selected'
	const selected = Node.sequence({ input: dictionary, output: v.string(), returns: (b) => b.input([key]) })
	expect((await drive(selected, { value: { selected: 'Dynamic' } })).processed).toEqual({
		status: 'success',
		value: 'Dynamic',
	})
	expect((await drive(selected, { value: {} })).processed).toEqual({
		status: 'failure',
		error: { code: 'binding', message: 'Binding evaluation failed' },
	})
})
