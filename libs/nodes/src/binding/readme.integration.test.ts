import { readFileSync } from 'node:fs'

import { v } from 'valleyed'
import { expect, it } from 'vitest'

import { Binding, InvocationHistory, Node, Registry, type DeepReadonly } from '@gorchestra/nodes'

function bindingExample() {
	const Document = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_context, invocation) => ({ status: 'success', value: `Release note: ${invocation.input}` }),
	})
	const Review = Node.from({
		input: v.object({ document: v.string() }),
		output: v.object({ approved: v.boolean() }),
		run: (_context, invocation) => ({
			status: 'success',
			value: { approved: invocation.input.document === 'Release note: Draft' },
		}),
	})
	const literal = Binding.literal(false)
	const Base = Node.sequence({ input: v.string(), output: v.boolean(), returns: () => literal })
	const Pipeline = Base.step('initialWork', Document, (b) => b.input())
		.step('review', Review, (b) => b.object({ document: b.step('initialWork', 'output') }))
		.returns(v.boolean(), (b) => b.step('review', 'output', ['approved']))
	const TextResult = Pipeline.returns(v.string(), (b) => b.literal('done'))
	class DocumentLength extends Binding<number, { input: string }> {
		override getValue(accumulator: DeepReadonly<{ input: string }>): number {
			return accumulator.input.length
		}
	}
	const Report = Pipeline.returns(
		v.object({ approved: v.boolean(), documents: v.array(v.string()), length: v.number() }),
		(b) =>
			b.object({
				approved: b.step('review', 'output', ['approved']),
				documents: b.array([b.input(), b.step('initialWork', 'output')]),
				length: new DocumentLength(),
			}),
	)
	const Ready = Node.from({ output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const NoInput = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(false) })
		.step('ready', Ready)
		.returns(v.boolean(), (b) => b.step('ready', 'output'))
	return { Base, Pipeline, TextResult, Report, NoInput }
}

async function executeExample(node: unknown, input?: string) {
	const registry = new Registry({
		backends: [{ load: () => ({ status: 'success', version: 'release-7', exports: { Pipeline: node } }) }],
	})
	const definition = await registry.resolve({
		type: 'reference',
		module: 'pipelines',
		export: 'Pipeline',
		selector: 'stable',
	})
	if (definition.status !== 'success') throw new Error('Definition resolution failed', { cause: definition.error })
	const context = { registry, getChildResult: () => Promise.resolve({ status: 'none' as const }) }
	const records: Record<string, unknown>[] = [
		{
			id: 'I1',
			run: ['E1'],
			scope: [],
			stage: { type: 'initial', node: definition.ast, ...(input === undefined ? {} : { input }) },
			turn: { type: 'start' },
		},
	]
	for (;;) {
		const record = records.at(-1)!
		const id = record['id'] as string
		let history = await InvocationHistory.compile(context, JSON.stringify(records), id)
		const prepared = history.prepare()
		expect(prepared?.status).toBe('success')
		record['prepared'] = { at: 'host-prepared', outcome: prepared }
		history = await history.recompile(JSON.stringify(records))
		expect(history.prepare()).toBeNull()
		const returned = await history.run()
		expect(returned).not.toBeNull()
		record['returned'] = { at: 'host-returned', outcome: returned }
		history = await history.recompile(JSON.stringify(records))
		expect(await history.run()).toBeNull()
		const processed = history.process()
		expect(processed?.status).toBe('success')
		record['processed'] = { at: 'host-processed', outcome: processed }
		history = await history.recompile(JSON.stringify(records))
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toBeNull()
		expect(history.process()).toBeNull()
		const next = history.next()
		if (next.length === 0) return { records, processed, ast: definition.ast }
		expect(next).toHaveLength(1)
		const instruction = next[0]!
		records.push({
			id: `I${records.length + 1}`,
			run: instruction.run,
			scope: instruction.scope,
			stage: instruction.stage,
			turn: instruction.turn,
		})
	}
}

it('byte-binds and executes README factories, selectors, composites and custom code through public JSON checkpoints', async () => {
	const source = readFileSync(new URL('./readme.integration.test.ts', import.meta.url), 'utf8')
	const body = source.slice(
		source.indexOf('function bindingExample()'),
		source.indexOf('\nasync function executeExample'),
	)
	const code =
		"import { v } from 'valleyed'\nimport { Binding, Node, type DeepReadonly } from '@gorchestra/nodes'\n\n" +
		body.trimEnd() +
		'\n\nconst { Base, Pipeline, TextResult, Report, NoInput } = bindingExample()'
	const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
	const section = readme.slice(readme.indexOf('## Immutable construction'))
	const start = section.indexOf('```ts\n') + 6
	expect(section.slice(start, section.indexOf('\n```', start))).toBe(code)
	const { Base, Pipeline, TextResult, Report, NoInput } = bindingExample()
	expect((await executeExample(Base, 'Draft')).processed).toEqual({ status: 'success', value: false })
	const pipeline = await executeExample(Pipeline, 'Draft')
	expect(pipeline.processed).toEqual({ status: 'success', value: true })
	expect(pipeline.ast).toEqual({ type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'release-7' })
	expect(pipeline.records).toHaveLength(4)
	expect(pipeline.records[1]?.['processed']).toEqual({
		at: 'host-processed',
		outcome: { status: 'success', value: 'Release note: Draft' },
	})
	expect(pipeline.records[2]?.['prepared']).toEqual({
		at: 'host-prepared',
		outcome: { status: 'success', value: { document: 'Release note: Draft' } },
	})
	expect((await executeExample(TextResult, 'Draft')).processed).toEqual({ status: 'success', value: 'done' })
	expect((await executeExample(Report, 'Draft')).processed).toEqual({
		status: 'success',
		value: { approved: true, documents: ['Draft', 'Release note: Draft'], length: 5 },
	})
	const noInput = await executeExample(NoInput)
	expect(noInput.processed).toEqual({ status: 'success', value: true })
	expect(noInput.records[0]?.['prepared']).toEqual({ at: 'host-prepared', outcome: { status: 'success' } })
	expect(noInput.records[1]?.['prepared']).toEqual({ at: 'host-prepared', outcome: { status: 'success' } })
})
