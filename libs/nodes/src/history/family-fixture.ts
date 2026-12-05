import { PipeError, v } from 'valleyed'
import { expect, vi } from 'vitest'

import {
	InvocationHistory,
	Node,
	Registry,
	type HistoryContext,
	type InvocationInstruction,
	type PreparedNodeAST,
	type JSONValue,
	type ChildResult,
} from '@gorchestra/nodes'

import { nodeDefinition } from '../node'
import { completedEvidence } from './evidence'
import { executionTerminal } from './progression'
import { validateInvocations } from './records'

export const leafAST = { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const
export const parentAST = { type: 'reference', module: 'parents', export: 'Parent', version: 'v1' } as const
export const failure = (message = 'Node returned an unsupported outcome') => ({
	status: 'failure',
	error: { code: 'execution', message },
})
export function checkpoint<T>(outcome: T) {
	return { at: 'host', outcome }
}
export function admission(node: PreparedNodeAST, input: unknown, id = 'I1', run: readonly string[] = ['E1']) {
	return {
		id,
		run,
		scope: [],
		stage: { type: 'initial', node, ...(input === undefined ? {} : { input }) },
		turn: { type: 'start' },
	}
}
export function admit(instruction: InvocationInstruction, id: string) {
	switch (instruction.execution.type) {
		case 'admit':
			return {
				id,
				run: instruction.run,
				scope: instruction.scope,
				stage: { ...instruction.stage, node: instruction.execution.node },
				turn: instruction.turn,
			}
		case 'advance':
			return {
				id,
				run: instruction.run,
				scope: instruction.scope,
				stage: instruction.stage,
				turn: instruction.turn,
			}
		default:
			throw new Error('Invalid instruction')
	}
}
export function family(exports: Record<string, Record<string, unknown>>, records: Record<string, unknown>[]) {
	const requests: unknown[] = []
	const registry = new Registry({
		backends: [
			{
				load(request) {
					requests.push(request)
					const module = exports[request.module]
					return module === undefined
						? { status: 'not-found' }
						: { status: 'success', version: 'v1', exports: module }
				},
			},
		],
	})
	const resolution = vi.spyOn(registry, 'resolve')
	const context = (run: readonly string[]): HistoryContext => ({
		registry,
		async getChildResult(id): Promise<ChildResult> {
			const parsed = validateInvocations(JSON.stringify(records))
			if (parsed instanceof PipeError) throw new Error('Invalid fixture history')
			const path = JSON.stringify([...run, id])
			const children = parsed.filter((record) => JSON.stringify(record.run) === path)
			const initial = children.find((record) => record.stage.type === 'initial' && record.turn.type === 'start')
			if (initial === undefined) return { status: 'none' }
			if (initial.stage.type !== 'initial' || !('node' in initial.stage)) throw new Error('Invalid admission')
			const resolved = await registry.resolve(initial.stage.node)
			if (resolved.status !== 'success') throw new Error('Missing fixture Node')
			const invocations = new Map(children.map((record) => [record.id, completedEvidence(record)]))
			const terminal = executionTerminal(nodeDefinition(resolved.node), {
				run: [...run, id],
				root: { steps: new Map(), nested: new Map() },
				invocations,
			})
			return structuredClone(terminal?.outcome ?? { status: 'pending' }) as ChildResult
		},
	})
	return { registry, requests, resolution, context }
}
export async function drive(host: ReturnType<typeof family>, records: Record<string, unknown>[], id: string) {
	const record = records.find((record) => record['id'] === id)!
	const run = record['run'] as string[]
	let history = await InvocationHistory.compile(host.context(run), JSON.stringify(records), id)
	const prepared = history.prepare()
	if (prepared !== null) record['prepared'] = checkpoint(prepared)
	history = await history.recompile(JSON.stringify(records))
	const returned = await history.run()
	if (returned !== null) record['returned'] = checkpoint(returned)
	history = await history.recompile(JSON.stringify(records))
	expect(await history.run()).toBeNull()
	const resolutions = host.resolution.mock.calls.length
	const processed = history.process()
	expect(host.resolution).toHaveBeenCalledTimes(resolutions)
	if (processed !== null) record['processed'] = checkpoint(processed)
	history = await history.recompile(JSON.stringify(records))
	const next = history.next()
	const calls = host.requests.length
	const nextResolutions = host.resolution.mock.calls.length
	expect(history.next()).toEqual(next)
	expect(host.requests).toHaveLength(calls)
	expect(host.resolution).toHaveBeenCalledTimes(nextResolutions)
	return { history, prepared, returned, processed, next }
}
export const leaf = Node.from({
	input: v.string(),
	output: v.string(),
	run: (_context, invocation) => ({ status: 'success', value: invocation.input }),
})

export async function requested(
	children: readonly { id: string; node: PreparedNodeAST; input?: JSONValue }[],
	child: unknown = leaf,
) {
	let calls = 0
	const parent = Node.from({
		input: v.string(),
		output: v.string(),
		continuation: v.null(),
		run: (_context, invocation) => {
			calls += 1
			switch (invocation.type) {
				case 'start':
					return { status: 'callChildren', children, continuation: null }
				case 'resume':
					return { status: 'success', value: invocation.input }
				default:
					throw new Error('Invalid invocation')
			}
		},
	})
	const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
	const host = family({ parents: { Parent: parent }, leaves: { Leaf: child } }, records)
	const result = await drive(host, records, 'I1')
	return { host, records, result, calls: () => calls }
}
