import { v } from 'valleyed'
import { describe, expect, it, vi } from 'vitest'

import {
	Binding,
	InvocationHistory,
	Node,
	Registry,
	type HistoryContext,
	type InvocationRecord,
} from '@gorchestra/nodes'

import { nodeDefinition } from '../node'

function checkpoint<Outcome>(outcome: Outcome) {
	return { at: 'sequence checkpoint', outcome }
}

function host(node: unknown): HistoryContext {
	return {
		registry: new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Pipeline: node } }) }],
		}),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}

async function drive(context: HistoryContext, ast: unknown, input: unknown) {
	const resolved = await context.registry.resolve(ast)
	if (resolved.status !== 'success') throw new Error('Expected registered sequence')
	const registeredAST = resolved.ast
	const records: Record<string, unknown>[] = [
		{
			id: 'I1',
			run: ['E1'],
			scope: [],
			stage: { type: 'initial', node: registeredAST, input },
			turn: { type: 'start' },
		},
	]
	const outcomes: unknown[] = []
	let current = 'I1'
	for (;;) {
		const record = records.find((candidate) => candidate['id'] === current)!
		let history = await InvocationHistory.compile(context, JSON.stringify(records), current)
		const prepared = history.prepare()
		expect(prepared).not.toBeNull()
		record['prepared'] = checkpoint(prepared)
		history = await history.recompile(JSON.stringify(records))
		expect(history.prepare()).toBeNull()
		const returned = await history.run()
		record['returned'] = checkpoint(returned)
		history = await history.recompile(JSON.stringify(records))
		expect(await history.run()).toBeNull()
		const processed = history.process()
		expect(processed).not.toBeNull()
		record['processed'] = checkpoint(processed)
		outcomes.push(processed)
		history = await history.recompile(JSON.stringify(records))
		const next = history.next()
		if (next.length === 0) return { records, outcomes }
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

describe('explicit sequence execution', () => {
	it('runs a registered code sequence through restored input, child and final checkpoints', async () => {
		const calls: string[] = []
		const Review = Node.from({
			input: v.string(),
			output: v.string(),
			run: (_context, invocation) => {
				calls.push(`review:${invocation.input}`)
				return { status: 'success', value: 'Reviewed' }
			},
		})
		const Pipeline = Node.sequence({
			input: v.string(),
			output: v.boolean(),
			returns: Binding.literal(true),
		}).step('review', Review, Binding.literal('Review'))
		const outputValidation = nodeDefinition(Pipeline).publicOutput.validate
		const resolved = await host(Pipeline).registry.resolve({
			type: 'reference',
			module: 'pipelines',
			export: 'Pipeline',
		})
		expect(resolved).toMatchObject({ status: 'success', node: Pipeline })
		if (resolved.status !== 'success') throw new Error('Expected exact registered sequence')
		expect(resolved.ast).toEqual({ type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' })
		const spy = vi.spyOn(nodeDefinition(Pipeline).publicOutput, 'validate')
		const inputSpy = vi.spyOn(nodeDefinition(Pipeline).input, 'validate')
		const result = await drive(host(Pipeline), resolved.ast, 'Draft')
		expect(calls).toEqual(['review:Review'])
		expect(result.outcomes).toEqual([
			{ status: 'success', value: 'Draft' },
			{ status: 'success', value: 'Reviewed' },
			{ status: 'success', value: true },
		])
		expect(result.records.at(0)?.['prepared']).toEqual(checkpoint({ status: 'success', value: 'Draft' }))
		expect(result.records.at(-1)?.['processed']).toEqual(checkpoint({ status: 'success', value: true }))
		expect(spy).toHaveBeenCalledTimes(1)
		expect(inputSpy).toHaveBeenCalledTimes(1)
		expect(outputValidation(true)).toBe(true)
	})

	it('keeps its declared object input independent of the first child string input', async () => {
		const seen: unknown[] = []
		const Review = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				seen.push(invocation.input)
				return { status: 'success', value: true }
			},
		})
		const Pipeline = Node.sequence({
			input: v.object({ title: v.string() }),
			output: v.boolean(),
			returns: Binding.literal(true),
		}).step('review', Review, Binding.literal('independent review input'))
		const result = await drive(
			host(Pipeline),
			{ type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
			{ title: 'Draft' },
		)
		expect(seen).toEqual(['independent review input'])
		expect(result.outcomes[0]).toEqual({ status: 'success', value: { title: 'Draft' } })
		expect(result.outcomes.at(-1)).toEqual({ status: 'success', value: true })
	})

	it('finalizes empty and nested sequences and keeps immutable returns/append ordering', async () => {
		const calls: string[] = []
		const Work = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				calls.push(invocation.input)
				return { status: 'success', value: true }
			},
		})
		const empty = Node.sequence({ input: v.string(), output: v.boolean(), returns: Binding.literal(true) })
		const emptyFinal: InvocationRecord<typeof empty> = {
			id: 'I2',
			run: ['E1'],
			scope: [],
			stage: { type: 'final', previous: 'I1' },
			turn: { type: 'start' },
			prepared: checkpoint({ status: 'success' as const }),
			returned: checkpoint({ status: 'success' as const, value: true }),
		}
		expect(emptyFinal.prepared.outcome).toEqual({ status: 'success' })
		const base = Node.sequence({ input: v.string(), output: v.boolean(), returns: Binding.literal(true) })
		const changed = base
			.returns(v.string(), Binding.literal('done'))
			.step('cleanup', Work, Binding.literal('after return'))
		const Nested = Node.sequence({
			input: v.string(),
			output: v.string(),
			returns: Binding.literal('nested'),
		}).step('work', Work, Binding.literal('nested work'))
		const outer = Node.sequence({ input: v.string(), output: v.boolean(), returns: Binding.literal(true) }).step(
			'nested',
			Nested,
			Binding.literal('nested input'),
		)
		const emptyRun = await drive(
			host(empty),
			{ type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
			'empty input',
		)
		expect(emptyRun.outcomes).toEqual([
			{ status: 'success', value: 'empty input' },
			{ status: 'success', value: true },
		])
		const changedRun = await drive(
			host(changed),
			{ type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
			'root',
		)
		expect(changedRun.outcomes.at(-1)).toEqual({ status: 'success', value: 'done' })
		expect(changedRun.records.at(-2)?.['stage']).toEqual({ type: 'step', stepId: 'cleanup', previous: 'I1' })
		expect(nodeDefinition(base).steps).toEqual([])
		expect(nodeDefinition(base).publicOutput.schema).toEqual({ type: 'boolean' })
		const nestedRun = await drive(
			host(outer),
			{ type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
			'root',
		)
		expect(nestedRun.outcomes.at(-1)).toEqual({ status: 'success', value: true })
		expect(nestedRun.records.map((record) => ({ scope: record['scope'], stage: record['stage'] }))).toEqual([
			{
				scope: [],
				stage: {
					type: 'initial',
					node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
					input: 'root',
				},
			},
			{ scope: ['nested'], stage: { type: 'nested', previous: 'I1' } },
			{ scope: ['nested'], stage: { type: 'step', stepId: 'work', previous: 'I2' } },
			{ scope: ['nested'], stage: { type: 'final', previous: 'I3' } },
			{ scope: [], stage: { type: 'final', previous: 'I4' } },
		])
		expect(calls).toEqual(['after return', 'nested work'])
	})

	it('materializes AST sequences directly from retained schemas and executes the same protocol', async () => {
		const calls: string[] = []
		const Review = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: (_context, invocation) => {
				calls.push(invocation.input)
				return { status: 'success', value: true }
			},
		})
		const registry = new Registry({
			backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Review } }) }],
		})
		const ast = {
			type: 'sequence',
			input: { type: 'string' },
			output: { type: 'boolean' },
			returns: { bind: 'literal', value: true },
			definitions: { Review: { type: 'reference', module: 'tools', export: 'Review' } },
			steps: [{ id: 'review', type: 'Review', input: { bind: 'literal', value: 'AST Review' } }],
		}
		const resolved = await registry.resolve(ast)
		expect(resolved.status).toBe('success')
		if (resolved.status !== 'success') throw new Error('Expected materialized sequence')
		const retained = nodeDefinition(resolved.node)
		if (retained.input === undefined) throw new Error('Expected AST declared input')
		expect(retained.steps[0]?.node).toBe(Review)
		expect(retained.input.schema).toEqual({ type: 'string' })
		expect(retained.output.schema).toEqual({})
		expect(retained.publicOutput.schema).toEqual({ type: 'boolean' })
		expect(resolved.ast).toEqual({
			...ast,
			definitions: { Review: { type: 'reference', module: 'tools', export: 'Review', version: 'v1' } },
		})
		const result = await drive(
			{ registry, getChildResult: () => Promise.resolve({ status: 'none' }) },
			resolved.ast,
			'AST root',
		)
		expect(calls).toEqual(['AST Review'])
		expect(result.outcomes.at(-1)).toEqual({ status: 'success', value: true })
	})
})
