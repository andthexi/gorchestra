import { v } from 'valleyed'
import { describe, expect, it, vi } from 'vitest'

import { Binding, InvocationHistory, Node, type InvocationInstruction, type PreparedNodeAST } from '@gorchestra/nodes'

import { nodeDefinition } from '../node'
import { leafAST, parentAST, checkpoint, admission, admit, family, drive, leaf, requested } from './family-fixture'

describe('actual detached child families', () => {
	it('joins grandchildren through their own parent turn, then resumes the exact outer requesting turn', async () => {
		const middleAST = { ...leafAST, export: 'Middle' }
		const events: unknown[] = []
		const middle = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.string(),
			async run(context, invocation) {
				events.push(structuredClone(invocation))
				switch (invocation.type) {
					case 'start':
						return {
							status: 'callChildren',
							children: [{ id: 'grandchild', node: leafAST, input: 'grand' }],
							continuation: 'middle continuation',
						}
					case 'resume':
						expect(await context.getChildResult('grandchild')).toEqual({
							status: 'success',
							value: 'grand',
						})
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const outer = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.string(),
			run: (_context, invocation) => {
				events.push(structuredClone(invocation))
				switch (invocation.type) {
					case 'start':
						return {
							status: 'callChildren',
							children: [{ id: 'middle', node: middleAST, input: 'middle' }],
							continuation: 'outer continuation',
						}
					case 'resume':
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const records: Record<string, unknown>[] = [admission(parentAST, 'outer')]
		const host = family({ parents: { Parent: outer }, leaves: { Middle: middle, Leaf: leaf } }, records)
		let id = 'I1'
		const instructions: InvocationInstruction[] = []
		for (;;) {
			const result = await drive(host, records, id)
			if (result.next.length === 0) break
			expect(result.next).toHaveLength(1)
			instructions.push(result.next[0]!)
			id = `I${records.length + 1}`
			records.push(admit(result.next[0]!, id))
		}
		expect(instructions.map((instruction) => [instruction.run, instruction.turn])).toEqual([
			[['E1', 'middle'], { type: 'start' }],
			[['E1', 'middle', 'grandchild'], { type: 'start' }],
			[['E1', 'middle'], { type: 'resume', from: 'I2' }],
			[['E1'], { type: 'resume', from: 'I1' }],
		])
		expect(events).toEqual([
			{ type: 'start', input: 'outer' },
			{ type: 'start', input: 'middle' },
			{ type: 'resume', input: 'middle', continuation: 'middle continuation' },
			{ type: 'resume', input: 'outer', continuation: 'outer continuation' },
		])
	})
	it('preserves earlier completed batches while processing a second batch and intervening wait without validator replay', async () => {
		const observations: unknown[] = []
		const continuation = v.define<{ phase?: number }, { phase?: number }>(() => ({}), {
			schema: () => ({
				type: 'object',
				properties: { phase: { type: 'integer', default: 1 } },
				required: ['phase'],
			}),
		})
		const parent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation,
			run: (_context, invocation) => {
				observations.push(structuredClone(invocation))
				switch (invocation.type) {
					case 'start':
						return {
							status: 'callChildren',
							children: [{ id: 'first', node: leafAST, input: 'first' }],
							continuation: {},
						}
					case 'resume':
						if (invocation.continuation.phase === 1)
							return {
								status: 'callChildren',
								children: [{ id: 'second', node: leafAST, input: 'second' }],
								continuation: { phase: 2 },
							}
						if (invocation.continuation.phase === 2)
							return { status: 'wait', duration: 1, continuation: { phase: 3 } }
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const inputContract = nodeDefinition(parent).input
		if (inputContract === undefined) throw new Error('Expected declared input contract')
		const inputSpy = vi.spyOn(inputContract, 'validate')
		const continuationSpy = vi.spyOn(nodeDefinition(parent).continuation!, 'validate')
		const outputSpy = vi.spyOn(nodeDefinition(leaf).output, 'validate')
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const host = family({ parents: { Parent: parent }, leaves: { Leaf: leaf } }, records)
		let id = 'I1'
		for (;;) {
			const result = await drive(host, records, id)
			if (result.next.length === 0) break
			id = `I${records.length + 1}`
			records.push(admit(result.next[0]!, id))
		}
		expect(observations).toEqual([
			{ type: 'start', input: 'original' },
			{ type: 'resume', input: 'original', continuation: { phase: 1 } },
			{ type: 'resume', input: 'original', continuation: { phase: 2 } },
			{ type: 'resume', input: 'original', continuation: { phase: 3 } },
		])
		expect(inputSpy).toHaveBeenCalledTimes(1)
		expect(continuationSpy).toHaveBeenCalledTimes(3)
		expect(outputSpy).toHaveBeenCalledTimes(2)
		vi.restoreAllMocks()
	})
	it('adopts full prepared sequence requests and all captured exact definitions without Registry access while processing/planning', async () => {
		const sequence: PreparedNodeAST = {
			type: 'sequence',
			input: { type: 'string' },
			output: { type: 'string' },
			returns: { bind: 'literal', value: 'sequence result' },
			definitions: {
				Leaf: leafAST,
				Unused: { ...leafAST, module: 'unused' },
				Inner: {
					type: 'sequence',
					output: true,
					returns: { bind: 'literal', value: null },
					steps: [{ id: 'leaf', type: 'Leaf', input: { bind: 'literal', value: 'inner' } }],
				},
			},
			steps: [{ id: 'nested', type: 'Inner' }],
		}
		const parent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: (_context, invocation) => {
				switch (invocation.type) {
					case 'start':
						return {
							status: 'callChildren',
							children: [{ id: 'sequence', node: sequence, input: 'initial' }],
							continuation: null,
						}
					case 'resume':
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const host = family({ parents: { Parent: parent }, leaves: { Leaf: leaf }, unused: { Leaf: leaf } }, records)
		let id = 'I1'
		const first = await drive(host, records, id)
		expect(first.processed).toMatchObject({
			status: 'callChildren',
			children: [{ node: sequence, run: ['E1', 'sequence'] }],
		})
		id = 'C1'
		records.push(admit(first.next[0]!, id))
		for (;;) {
			const result = await drive(host, records, id)
			if (result.next[0]?.run.length === 1) {
				expect(result.processed).toEqual({ status: 'success', value: 'sequence result' })
				break
			}
			expect(result.next).toHaveLength(1)
			id = `C${records.length}`
			records.push(admit(result.next[0]!, id))
		}
		expect(host.requests).toContainEqual({ module: 'unused', version: 'v1' })
	})
	it.each(['error', 'preparation', 'runtime', 'interruption'] as const)(
		'joins actual terminal child %s without fabricated successful completion',
		async (mode) => {
			let executions = 0
			const child = Node.from({
				input: v.string(),
				output: v.string(),
				error: v.string(),
				run: () => {
					executions += 1
					if (mode === 'error') return { status: 'error', error: 'denied' }
					if (mode === 'runtime') throw new Error('private diagnostic')
					return { status: 'success', value: 'done' }
				},
			})
			const fixture = await requested(
				[{ id: 'child', node: leafAST, input: mode === 'preparation' ? null : 'input' }],
				child,
			)
			fixture.records.push(admit(fixture.result.next[0]!, 'C1'))
			let history
			if (mode === 'interruption') {
				fixture.records[1]!['processed'] = checkpoint({
					status: 'failure',
					error: { code: 'interruption', message: 'Invocation interrupted' },
				})
				history = await InvocationHistory.compile(fixture.host.context(['E1', 'child']), fixture.records, 'C1')
				expect(history.prepare()).toBeNull()
				expect(await history.run()).toBeNull()
				expect(history.process()).toBeNull()
			} else {
				const childResult = await drive(fixture.host, fixture.records, 'C1')
				history = childResult.history
				expect(childResult.processed?.status).toBe(mode === 'error' ? 'error' : 'failure')
				if (mode === 'preparation') expect(fixture.records[1]).not.toHaveProperty('returned')
			}
			expect(history.next()[0]?.turn).toEqual({ type: 'resume', from: 'I1' })
			expect(await fixture.host.context(['E1']).getChildResult('child')).toMatchObject({
				status: mode === 'error' ? 'error' : 'failure',
			})
			fixture.records.push(admit(history.next()[0]!, 'R1'))
			expect((await history.recompile(fixture.records)).next()).toEqual([])
			expect((await drive(fixture.host, fixture.records, 'R1')).processed).toEqual({
				status: 'success',
				value: 'original',
			})
			expect(executions).toBe(mode === 'preparation' || mode === 'interruption' ? 0 : 1)
			expect(fixture.calls()).toBe(2)
		},
	)
	it('admits all ten requests as one plan, ignores raw success, and joins the last fresh terminal checkpoint once', async () => {
		const children = Array.from({ length: 10 }, (_, index) => ({
			id: `C${index}`,
			node: leafAST,
			input: `input${index}`,
		}))
		const fixture = await requested(children)
		expect(fixture.result.next).toHaveLength(10)
		fixture.records.push(...fixture.result.next.map((instruction, index) => admit(instruction, `I${index + 2}`)))
		const last = fixture.records[10]!
		let history = await InvocationHistory.compile(fixture.host.context(['E1', 'C9']), fixture.records, 'I11')
		last['prepared'] = checkpoint(history.prepare())
		last['returned'] = checkpoint(await history.run())
		history = await history.recompile(JSON.stringify(fixture.records))
		expect(history.next()).toEqual([])
		for (let index = 0; index < 9; index++)
			expect((await drive(fixture.host, fixture.records, `I${index + 2}`)).next).toEqual([])
		history = await history.recompile(JSON.stringify(fixture.records))
		last['processed'] = checkpoint(history.process())
		const fresh = await history.recompile(JSON.stringify(fixture.records))
		expect(fresh.next()).toHaveLength(1)
		expect(fresh.next()[0]?.turn).toEqual({ type: 'resume', from: 'I1' })
		fixture.records.push(admit(fresh.next()[0]!, 'Resume'))
		expect((await fresh.recompile(fixture.records)).next()).toEqual([])
	})
	it('admits independent children and joins only a complete nested waiting child with exactly one parent resume', async () => {
		const observations: unknown[] = []
		const waitingObservations: unknown[] = []
		const parent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.object({ phase: v.string() }),
			async run(context, invocation) {
				observations.push(structuredClone(invocation))
				switch (invocation.type) {
					case 'start':
						return {
							status: 'callChildren',
							children: [
								{ id: ' a/b ', node: leafAST, input: 'first' },
								{ id: 'second', node: { ...leafAST, export: 'Nested' }, input: 'nested' },
							],
							continuation: { phase: 'join' },
						}
					case 'resume': {
						const one = await context.getChildResult(' a/b ')
						const two = await context.getChildResult('second')
						expect(await context.getChildResult('missing')).toEqual({ status: 'none' })
						expect(one).toEqual({ status: 'success', value: 'first' })
						expect(two).toEqual({ status: 'success', value: 'nested' })
						return { status: 'success', value: invocation.input }
					}
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const waiting = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: (_context, invocation) => {
				waitingObservations.push(structuredClone(invocation))
				switch (invocation.type) {
					case 'start':
						return { status: 'wait', duration: 1, continuation: null }
					case 'resume':
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const inner = Node.sequence({ input: v.string(), output: v.string(), returns: Binding.literal('inner') })
			.step('initialWork', waiting, Binding.literal('inner'))
			.step('after', leaf, Binding.literal('after'))
		const nested = Node.sequence({ input: v.string(), output: v.string(), returns: Binding.literal('nested') })
			.step('initialWork', leaf, Binding.literal('nested'))
			.step('inner', inner, Binding.literal('inner'))
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const host = family({ parents: { Parent: parent }, leaves: { Leaf: leaf, Nested: nested } }, records)
		const request = await drive(host, records, 'I1')
		expect(request.next).toHaveLength(2)
		expect(request.next.map((instruction) => instruction.execution.type)).toEqual(['admit', 'admit'])
		expect(request.returned).not.toHaveProperty('children.0.run')
		records.push(...request.next.map((instruction, index) => admit(instruction, `C${index}`)))
		expect((await request.history.recompile(records)).next()).toEqual([])
		expect((await drive(host, records, 'C0')).next).toEqual([])
		let id = 'C1'
		let terminal
		for (;;) {
			const result = await drive(host, records, id)
			if (result.next[0]?.run.length === 1) {
				terminal = result
				break
			}
			expect(result.next).toHaveLength(1)
			expect(result.next[0]?.run).toEqual(['E1', 'second'])
			expect(await host.context(['E1']).getChildResult('second')).toEqual({ status: 'pending' })
			id = `C${records.length}`
			records.push(admit(result.next[0]!, id))
		}
		expect(
			records.slice(2).map((record) => [record['id'], record['scope'], record['stage'], record['turn']]),
		).toEqual([
			['C1', [], { type: 'initial', node: { ...leafAST, export: 'Nested' }, input: 'nested' }, { type: 'start' }],
			['C3', [], { type: 'step', stepId: 'initialWork', previous: 'C1' }, { type: 'start' }],
			['C4', ['inner'], { type: 'nested', previous: 'C3' }, { type: 'start' }],
			['C5', ['inner'], { type: 'step', stepId: 'initialWork', previous: 'C4' }, { type: 'start' }],
			['C6', ['inner'], { type: 'step', stepId: 'initialWork', previous: 'C4' }, { type: 'resume', from: 'C5' }],
			['C7', ['inner'], { type: 'step', stepId: 'after', previous: 'C6' }, { type: 'start' }],
			['C8', ['inner'], { type: 'final', previous: 'C7' }, { type: 'start' }],
			['C9', [], { type: 'final', previous: 'C8' }, { type: 'start' }],
		])
		expect(records[3]?.['processed']).toEqual(checkpoint({ status: 'success', value: 'nested' }))
		expect(records[6]?.['processed']).toEqual(checkpoint({ status: 'success', value: 'inner' }))
		expect(records[7]?.['processed']).toEqual(checkpoint({ status: 'success', value: 'after' }))
		expect(waitingObservations).toEqual([
			{ type: 'start', input: 'inner' },
			{ type: 'resume', input: 'inner', continuation: null },
		])
		expect(terminal.next).toEqual([
			{
				execution: { type: 'advance' },
				run: ['E1'],
				scope: [],
				stage: { type: 'initial' },
				turn: { type: 'resume', from: 'I1' },
			},
		])
		records.push(admit(terminal.next[0]!, 'R1'))
		expect((await terminal.history.recompile(records)).next()).toEqual([])
		const resumed = await drive(host, records, 'R1')
		expect(resumed.prepared).toBeNull()
		expect(resumed.processed).toEqual({ status: 'success', value: 'original' })
		expect(resumed.next).toEqual([])
		expect(observations).toEqual([
			{ type: 'start', input: 'original' },
			{ type: 'resume', input: 'original', continuation: { phase: 'join' } },
		])
	})
})
