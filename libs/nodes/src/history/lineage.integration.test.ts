import { v } from 'valleyed'
import { describe, expect, it } from 'vitest'

import { InvocationHistory, Node, type InvocationInstruction } from '@gorchestra/nodes'

import { leafAST, parentAST, failure, admission, admit, family, drive, leaf, requested } from './family-fixture'

describe('family lineage validation', () => {
	it('rejects multiple processed requesters and conflicting exact definition names even without child admissions', async () => {
		const fixture = await requested([{ id: 'child', node: leafAST, input: 'input' }])
		fixture.records.push(admit(fixture.result.next[0]!, 'C1'))
		const child = await drive(fixture.host, fixture.records, 'C1')
		fixture.records.push(admit(child.next[0]!, 'R1'))
		const duplicate = fixture.records[2]!
		duplicate['returned'] = fixture.records[0]!['returned']
		duplicate['processed'] = fixture.records[0]!['processed']
		await expect(InvocationHistory.compile(fixture.host.context(['E1']), fixture.records, 'R1')).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
		const changed = structuredClone(fixture.records[0]!)
		const call = (changed['processed'] as { outcome: { children: { node: unknown }[] } }).outcome
		call.children[0]!.node = { ...leafAST, export: 'Other' }
		await expect(InvocationHistory.compile(fixture.host.context(['E1']), [changed], 'I1')).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
	})
	it('rejects child IDs reused from nested scopes after an earlier successful requesting stage', async () => {
		const request = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: (_context, invocation) => {
				switch (invocation.type) {
					case 'start':
						return {
							status: 'callChildren',
							children: [{ id: 'same', node: leafAST, input: 'child' }],
							continuation: null,
						}
					case 'resume':
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const nested = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('nested') })
			.step('initialWork', leaf, (b) => b.literal('nested'))
			.step('request', request, (b) => b.literal('nested request'))
		const pipeline = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('original') })
			.step('initialWork', request, (b) => b.literal('original'))
			.step('nested', nested, (b) => b.literal('nested'))
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const host = family({ parents: { Parent: pipeline }, leaves: { Leaf: leaf } }, records)
		let id = 'I1'
		for (;;) {
			const result = await drive(host, records, id)
			if (result.processed?.status === 'failure') {
				expect(result.processed).toEqual(failure())
				expect(records.at(-1)).toMatchObject({
					scope: ['nested'],
					stage: { type: 'step', stepId: 'request' },
				})
				break
			}
			id = `I${records.length + 1}`
			records.push(admit(result.next[0]!, id))
		}
		expect(records[1]).toMatchObject({
			scope: [],
			stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
			processed: { outcome: { status: 'callChildren', children: [{ id: 'same', run: ['E1', 'same'] }] } },
		})
		expect(records[3]).toMatchObject({
			scope: [],
			stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
			processed: { outcome: { status: 'success', value: 'original' } },
		})
		expect(records[5]).toMatchObject({
			scope: ['nested'],
			stage: { type: 'step', stepId: 'initialWork', previous: 'I5' },
			processed: { outcome: { status: 'success', value: 'nested' } },
		})
	})
	it('rejects missing/raw-only/conflicting request admission and premature resumes, accepting order-independent exact JSON values', async () => {
		const input = { z: 'exact', a: { b: 2, a: 1 } }
		const fixture = await requested([{ id: 'child', node: leafAST, input }])
		const child = admit(fixture.result.next[0]!, 'C1')
		const resume: InvocationInstruction = {
			execution: { type: 'advance' },
			run: ['E1'],
			scope: [],
			stage: { type: 'initial' },
			turn: { type: 'resume', from: 'I1' },
		}
		const parent = fixture.records[0]!
		const rawParent = { ...parent }
		delete rawParent['processed']
		for (const invalid of [
			[child],
			[rawParent, child],
			[parent, { ...child, stage: { ...child.stage, input: 'wrong' } }],
			[
				parent,
				{ ...child, stage: { ...child.stage, node: { ...leafAST, export: 'Parent', module: 'parents' } } },
			],
			[parent, { ...child, run: ['E1', 'wrong'] }],
			[parent, { ...child, run: ['other', 'child'] }],
			[parent, child, { ...child, id: 'competing' }],
			[parent, admit(resume, 'R1')],
			[parent, child, admit(resume, 'R1')],
		])
			await expect(
				InvocationHistory.compile(
					fixture.host.context(['E1']),
					invalid,
					invalid.some((record) => record.id === 'C1') ? 'C1' : 'R1',
				),
			).rejects.toThrow(new TypeError('Invalid invocation history'))
		const malformedParent = structuredClone(parent)
		Reflect.set((malformedParent['processed'] as { outcome: { children: unknown[] } }).outcome, 'children', [
			{ id: 'child', node: leafAST, input, run: ['E1', 'wrong'] },
		])
		await expect(
			InvocationHistory.compile(fixture.host.context(['E1']), [malformedParent, child], 'C1'),
		).rejects.toThrow(new TypeError('Invalid invocation history'))
		const duplicate = structuredClone(parent)
		const raw = (duplicate['returned'] as { outcome: { children: unknown[] } }).outcome
		raw.children.push({ id: 'child', node: leafAST, input })
		const processed = (duplicate['processed'] as { outcome: { children: unknown[] } }).outcome
		processed.children.push({ id: 'child', node: leafAST, input, run: ['E1', 'child'] })
		await expect(InvocationHistory.compile(fixture.host.context(['E1']), [duplicate, child], 'C1')).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
		const equivalent = {
			...child,
			stage: {
				...child.stage,
				node: { version: 'v1', export: 'Leaf', module: 'leaves', type: 'reference' },
				input: { a: { a: 1, b: 2 }, z: 'exact' },
			},
		}
		const history = await InvocationHistory.compile(
			fixture.host.context(['E1', 'child']),
			[equivalent, parent],
			'C1',
		)
		expect(history.canWork()).toBe(true)
		expect((await fixture.result.history.recompile(fixture.records)).next()).toHaveLength(1)
	})
	it('rejects IDs reused after child-call resume and later composition stages without rejecting identical IDs on different parents', async () => {
		const parent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => ({
				status: 'callChildren',
				children: [{ id: 'same', node: leafAST, input: 'child' }],
				continuation: null,
			}),
		})
		const stageParent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: (_context, invocation) => {
				switch (invocation.type) {
					case 'start':
						return {
							status: 'callChildren',
							children: [{ id: 'same', node: leafAST, input: 'child' }],
							continuation: null,
						}
					case 'resume':
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		for (const composed of [
			parent,
			Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('original') })
				.step('initialWork', leaf, (b) => b.literal('original'))
				.step('request', stageParent, (b) => b.literal('request'))
				.step('again', stageParent, (b) => b.literal('again')),
		]) {
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const host = family({ parents: { Parent: composed }, leaves: { Leaf: leaf } }, records)
			let id = 'I1'
			for (;;) {
				const result = await drive(host, records, id)
				if (result.processed?.status === 'failure') {
					expect(result.processed).toEqual(failure())
					break
				}
				if (result.next[0]?.execution.type === 'admit') {
					id = `C${records.length}`
					records.push(admit(result.next[0], id))
				} else {
					id = `R${records.length}`
					records.push(admit(result.next[0]!, id))
				}
			}
		}
		const records: Record<string, unknown>[] = [
			admission(parentAST, 'one', 'P1', ['E1']),
			admission(parentAST, 'two', 'P2', ['E2']),
		]
		const host = family({ parents: { Parent: parent }, leaves: { Leaf: leaf } }, records)
		for (const id of ['P1', 'P2']) {
			const result = await drive(host, records, id)
			expect(result.processed?.status).toBe('callChildren')
			records.push(admit(result.next[0]!, `C${id}`))
		}
		expect((await drive(host, records, 'CP1')).next[0]?.run).toEqual(['E1'])
		expect((await drive(host, records, 'CP2')).next[0]?.run).toEqual(['E2'])
	})
})
