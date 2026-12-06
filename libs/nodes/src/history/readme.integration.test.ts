import { readFileSync } from 'node:fs'

import { v } from 'valleyed'
import { expect, it } from 'vitest'

import { InvocationHistory, Node, Registry, type InvocationRecord } from '@gorchestra/nodes'

async function checkpointExample() {
	const Document = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_context, invocation) => ({ status: 'success', value: `Release note: ${invocation.input}` }),
	})
	const registry = new Registry({
		backends: [{ load: () => ({ status: 'success', version: 'release-7', exports: { Document } }) }],
	})
	const definition = await registry.resolve({
		type: 'reference',
		module: 'documents',
		export: 'Document',
		selector: 'stable',
	})
	if (definition.status !== 'success') throw new Error('Definition resolution failed', { cause: definition.error })
	const initial = {
		id: 'I1',
		run: ['E1'],
		scope: [],
		stage: { type: 'initial', node: definition.ast, input: 'Draft' },
		turn: { type: 'start' },
	} as const satisfies InvocationRecord
	const context = { registry, getChildResult: () => Promise.resolve({ status: 'none' as const }) }
	let records: InvocationRecord[] = [initial]
	let history = await InvocationHistory.compile(context, JSON.stringify(records), 'I1')
	const prepared = history.prepare()
	if (prepared === null || prepared.status !== 'success') throw new Error('Preparation did not succeed')
	const preparedRecord = { ...initial, prepared: { at: 'host-prepared', outcome: prepared } }
	records = [preparedRecord]
	history = await history.recompile(JSON.stringify(records))
	const returned = await history.run()
	if (returned === null) throw new Error('No new return')
	const returnedRecord = { ...preparedRecord, returned: { at: 'host-returned', outcome: returned } }
	records = [returnedRecord]
	history = await history.recompile(JSON.stringify(records))
	const processed = history.process()
	if (processed === null) throw new Error('No new processed outcome')
	records = [{ ...returnedRecord, processed: { at: 'host-processed', outcome: processed } }]
	const fresh = await history.recompile(JSON.stringify(records))
	return { records, prepared, returned, processed, next: fresh.next(), repeated: fresh.process() }
}

it('executes the exact README checkpoint example with typed cumulative records and fresh planning', async () => {
	const source = readFileSync(new URL('./readme.integration.test.ts', import.meta.url), 'utf8')
	const body = source.slice(source.indexOf('async function checkpointExample()'), source.indexOf("\nit('executes"))
	const code =
		"import { v } from 'valleyed'\nimport { InvocationHistory, Node, Registry, type InvocationRecord } from '@gorchestra/nodes'\n\n" +
		body.trimEnd() +
		'\n\nawait checkpointExample()'
	const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
	const executionSection = readme.slice(readme.indexOf('## Invocation execution'))
	const documented = executionSection.slice(
		executionSection.indexOf('```ts\n') + 6,
		executionSection.indexOf('\n```', executionSection.indexOf('```ts\n') + 6),
	)
	expect(documented).toBe(code)
	const result = await checkpointExample()
	expect(result.prepared).toEqual({ status: 'success', value: 'Draft' })
	expect(result.returned).toEqual({ status: 'success', value: 'Release note: Draft' })
	expect(result.processed).toEqual({ status: 'success', value: 'Release note: Draft' })
	expect(result.next).toEqual([])
	expect(result.repeated).toBeNull()
	expect(result.records[0]).toEqual({
		id: 'I1',
		run: ['E1'],
		scope: [],
		stage: {
			type: 'initial',
			node: { type: 'reference', module: 'documents', export: 'Document', version: 'release-7' },
			input: 'Draft',
		},
		turn: { type: 'start' },
		prepared: { at: 'host-prepared', outcome: { status: 'success', value: 'Draft' } },
		returned: { at: 'host-returned', outcome: { status: 'success', value: 'Release note: Draft' } },
		processed: { at: 'host-processed', outcome: { status: 'success', value: 'Release note: Draft' } },
	})
})
