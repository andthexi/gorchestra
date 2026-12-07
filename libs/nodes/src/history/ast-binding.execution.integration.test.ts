import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import { Node, Registry, InvocationHistory, type HistoryContext, type PreparedNodeAST } from '@gorchestra/nodes'

import { nodeDefinition } from '../node'

function checkpoint<T>(outcome: T) {
	return { at: 'binding checkpoint', outcome }
}

function host(exports: Record<string, unknown>, loads: string[]): HistoryContext {
	return {
		registry: new Registry({
			backends: [
				{
					load: (request) => {
						loads.push(request.module)
						return { status: 'success', version: 'v1', exports }
					},
				},
			],
		}),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}

async function drive(
	exports: Record<string, unknown>,
	definition: PreparedNodeAST,
	input: { value: unknown } | undefined = undefined,
) {
	const loads: string[] = []
	const records: Record<string, unknown>[] = [
		{
			id: 'I1',
			run: ['E1'],
			scope: [],
			stage: {
				type: 'initial',
				node: definition,
				...(input === undefined ? {} : { input: input.value }),
			},
			turn: { type: 'start' },
		},
	]
	let current = 'I1'
	for (;;) {
		const record = records.find((r) => r['id'] === current)!
		let history = await InvocationHistory.compile(host(exports, loads), JSON.stringify(records), current)
		const prepared = history.prepare()
		if (prepared === null) expect(record['turn']).toMatchObject({ type: 'resume' })
		else record['prepared'] = checkpoint(prepared)
		history = await InvocationHistory.compile(host(exports, loads), JSON.stringify(records), current)
		expect(history.prepare()).toBeNull()
		const returned = await history.run()
		if (returned !== null) record['returned'] = checkpoint(returned)
		history = await history.recompile(JSON.stringify(records))
		expect(await history.run()).toBeNull()
		const processed = history.process()
		expect(processed).not.toBeNull()
		record['processed'] = checkpoint(processed)
		history = await InvocationHistory.compile(host(exports, loads), JSON.stringify(records), current)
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

it('matches all-five-form AST and code execution through saved JSON checkpoints without producer replay', async () => {
	const review = Node.from({
		input: v.object({ document: v.string() }),
		output: v.boolean(),
		run: (_ctx, i) => ({ status: 'success', value: i.input.document === 'Draft' }),
	})
	const code = Node.sequence({
		input: v.string(),
		output: v.object({ approved: v.boolean(), document: v.string(), values: v.array(v.string()) }),
		returns: (b) => b.object({ approved: b.literal(false), document: b.input(), values: b.array([]) }),
	})
		.step('review', review, (b) => b.object({ document: b.input() }))
		.returns(v.object({ approved: v.boolean(), document: v.string(), values: v.array(v.string()) }), (b) =>
			b.object({
				approved: b.step('review', 'output'),
				document: b.step('review', 'input', ['document']),
				values: b.array([b.input(), b.literal('literal')]),
			}),
		)
	const ast: PreparedNodeAST = {
		type: 'sequence',
		input: { type: 'string' },
		output: {
			type: 'object',
			properties: {
				approved: { type: 'boolean' },
				document: { type: 'string' },
				values: { type: 'array', items: { type: 'string' } },
			},
			required: ['approved', 'document', 'values'],
		},
		definitions: { Review: { type: 'reference', module: 'work', export: 'Review', version: 'v1' } },
		steps: [{ id: 'review', type: 'Review', input: { bind: 'object', fields: { document: { bind: 'input' } } } }],
		returns: {
			bind: 'object',
			fields: {
				approved: { bind: 'step', step: 'review', channel: 'output' },
				document: { bind: 'step', step: 'review', channel: 'input', path: ['document'] },
				values: { bind: 'array', items: [{ bind: 'input' }, { bind: 'literal', value: 'literal' }] },
			},
		},
	}
	const spy = vi.spyOn(nodeDefinition(review).input, 'validate')
	try {
		const result = await drive({ Review: review }, ast, { value: 'Draft' })
		const other = await drive(
			{ Pipeline: code },
			{ type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
			{ value: 'Draft' },
		)
		expect(result.processed).toEqual(other.processed)
		expect(result.processed).toEqual({
			status: 'success',
			value: { approved: true, document: 'Draft', values: ['Draft', 'literal'] },
		})
		expect(spy).toHaveBeenCalledTimes(2)
	} finally {
		vi.restoreAllMocks()
	}
})

it('materializes local nested caller and own-scope Bindings without leaking private local IDs', async () => {
	const leaf = Node.from({
		input: v.object({ document: v.string() }),
		output: v.string(),
		run: (_ctx, i) => ({ status: 'success', value: i.input.document }),
	})
	const ast: PreparedNodeAST = {
		type: 'sequence',
		input: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
		output: true,
		definitions: {
			Leaf: { type: 'reference', module: 'work', export: 'Leaf', version: 'v1' },
			Nested: {
				type: 'sequence',
				input: { type: 'string' },
				output: { type: 'string' },
				steps: [
					{ id: 'private', type: 'Leaf', input: { bind: 'object', fields: { document: { bind: 'input' } } } },
				],
				returns: { bind: 'step', step: 'private', channel: 'output' },
			},
		},
		steps: [{ id: 'nested', type: 'Nested', input: { bind: 'input', path: ['title'] } }],
		returns: {
			bind: 'array',
			items: [
				{ bind: 'step', step: 'nested', channel: 'output' },
				{ bind: 'step', step: 'nested', channel: 'input' },
			],
		},
	}
	expect((await drive({ Leaf: leaf }, ast, { value: { title: 'Local' } })).processed).toEqual({
		status: 'success',
		value: ['Local', 'Local'],
	})
})

it('preserves runtime missing-selection binding failures and receiver validation after prepared AST qualification', async () => {
	let calls = 0
	const leaf = Node.from({
		input: v.string(),
		output: v.string(),
		run: () => {
			calls += 1
			return { status: 'success', value: 'Ran' }
		},
	})
	const ast: PreparedNodeAST = {
		type: 'sequence',
		input: { type: 'object' },
		output: true,
		definitions: { Leaf: { type: 'reference', module: 'work', export: 'Leaf', version: 'v1' } },
		steps: [{ id: 'leaf', type: 'Leaf', input: { bind: 'input', path: ['missing'] } }],
		returns: { bind: 'literal', value: 'final' },
	}
	expect((await drive({ Leaf: leaf }, ast, { value: {} })).processed).toEqual({
		status: 'failure',
		error: { code: 'binding', message: 'Binding evaluation failed' },
	})
	expect(calls).toBe(0)
	expect((await drive({ Leaf: leaf }, ast, { value: { missing: 1 } })).processed).toEqual({
		status: 'failure',
		error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
	})
})

it('keeps AST literal data/defaults and empty composites isolated across repeated restoration', async () => {
	const ast: PreparedNodeAST = {
		type: 'sequence',
		output: { type: 'object', properties: { title: { type: 'string', default: 'Default' } } },
		returns: { bind: 'literal', value: {} },
	}
	for (let n = 0; n < 2; n += 1) {
		const result = await drive({}, ast)
		expect(result.processed).toEqual({ status: 'success', value: { title: 'Default' } })
		expect(result.records.at(-1)?.['returned']).toEqual(checkpoint({ status: 'success', value: {} }))
		expect(ast.returns).toEqual({ bind: 'literal', value: {} })
	}
	expect(
		(await drive({}, { type: 'sequence', output: true, returns: { bind: 'object', fields: {} } })).processed,
	).toEqual({ status: 'success', value: {} })
	expect(
		(await drive({}, { type: 'sequence', output: true, returns: { bind: 'array', items: [] } })).processed,
	).toEqual({ status: 'success', value: [] })
})
