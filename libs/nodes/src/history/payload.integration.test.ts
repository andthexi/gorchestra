import { v } from 'valleyed'
import { describe, expect, it } from 'vitest'

import { Binding, InvocationHistory, Node, type JSONValue } from '@gorchestra/nodes'

import {
	leafAST,
	parentAST,
	failure,
	checkpoint,
	admission,
	admit,
	family,
	drive,
	leaf,
	requested,
} from './family-fixture'

describe('child-call and full UTF-8 payload boundaries', () => {
	it('accepts the exact shared resume-envelope byte boundary and rejects one byte more before authored execution', async () => {
		const input = 'original'
		const overhead = new TextEncoder().encode(
			JSON.stringify({ type: 'resume', input, continuation: '' }),
		).byteLength
		for (const extra of [0, 1]) {
			const continuation = 'a'.repeat(1_048_576 - overhead + extra)
			let calls = 0
			const parent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.string(),
				run: (_context, invocation) => {
					calls += 1
					switch (invocation.type) {
						case 'start':
							return { status: 'wait', duration: 1, continuation }
						case 'resume':
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const records: Record<string, unknown>[] = [admission(parentAST, input)]
			const host = family({ parents: { Parent: parent } }, records)
			const first = await drive(host, records, 'I1')
			if (first.processed?.status !== 'wait') throw new Error('Expected valid initial wait')
			records.push(admit(first.next[0]!, 'R1'))
			const resumed = await drive(host, records, 'R1')
			expect(resumed.processed).toEqual(
				extra === 0 ? { status: 'success', value: input } : failure('Node payload exceeds limit'),
			)
			expect(calls).toBe(extra === 0 ? 2 : 1)
		}
	})
	it.each(['initial', 'final'] as const)(
		'accepts exact evaluated %s output bytes after defaulting and preserves raw evidence on one-byte excess',
		async (stage) => {
			const overhead = new TextEncoder().encode(JSON.stringify({ value: '' })).byteLength
			for (const extra of [0, 1]) {
				const value = 'a'.repeat(1_048_576 - overhead + extra)
				const contract = v.define<{ value?: string }, { value?: string }>(() => ({}), {
					schema: () => ({
						type: 'object',
						properties: { value: { type: 'string', default: value } },
						required: ['value'],
					}),
				})
				const empty = v.define<{ value?: string }, { value?: string }>(() => ({}), { schema: () => ({}) })
				const parent = Node.from({
					input: empty,
					output: stage === 'initial' ? contract : empty,
					run: () => ({ status: 'success', value: {} }),
				})
				const selected =
					stage === 'final'
						? Node.sequence({ input: empty, output: contract, returns: Binding.literal({}) }).step(
								'initialWork',
								parent,
								Binding.literal({}),
							)
						: parent
				const records: Record<string, unknown>[] = [admission(parentAST, {})]
				const host = family({ parents: { Parent: selected } }, records)
				let result = await drive(host, records, 'I1')
				if (stage === 'final') {
					records.push(admit(result.next[0]!, 'P1'))
					result = await drive(host, records, 'P1')
					expect(result.processed).toEqual({ status: 'success', value: {} })
					records.push(admit(result.next[0]!, 'F1'))
					result = await drive(host, records, 'F1')
				}
				expect(result.returned).toEqual({ status: 'success', value: {} })
				expect(result.processed).toEqual(
					extra === 0 ? { status: 'success', value: { value } } : failure('Node payload exceeds limit'),
				)
			}
		},
	)
	it('contains authored live Nodes and recursive child-call continuation exceptions at their owning phases', async () => {
		const live = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: 'live' }),
		})
		const parent: unknown = Reflect.apply(Node.from, Node, [
			{
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: () => ({ status: 'callChildren', children: [{ id: 'live', node: live }], continuation: null }),
			},
		])
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const result = await drive(family({ parents: { Parent: parent } }, records), records, 'I1')
		expect(result.processed).toEqual(failure())
		expect(result.next).toEqual([])
		const recursive = v.define<JSONValue, JSONValue>(() => ({}), {
			schema: () => ({ type: 'object', properties: { next: { $ref: '#' } } }),
		})
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: recursive,
			run: () => ({ status: 'callChildren', children: [{ id: 'child', node: leafAST }], continuation: {} }),
		})
		const cyclic: { next?: unknown } = {}
		cyclic.next = cyclic
		const raw = { status: 'callChildren', children: [{ id: 'child', node: leafAST }], continuation: cyclic }
		const forged = [
			{
				...admission(parentAST, 'original'),
				prepared: checkpoint({ status: 'success', value: 'original' }),
				returned: checkpoint(raw),
			},
		]
		const history = await InvocationHistory.compile(
			family({ parents: { Parent: node } }, []).context(['E1']),
			forged,
			'I1',
		)
		expect(history.process()).toEqual(failure('Node processing failed'))
		expect(raw.continuation.next).toBe(cyclic)
	})
	it('accepts an exactly capped raw child-call envelope without charging deterministic lineage as authored payload', async () => {
		const envelope = (input: string) => ({
			status: 'callChildren',
			children: [{ id: 'child', node: leafAST, input }],
			continuation: null,
		})
		const overhead = new TextEncoder().encode(JSON.stringify(envelope(''))).byteLength
		const input = 'a'.repeat(1_048_576 - overhead)
		expect(new TextEncoder().encode(JSON.stringify(envelope(input))).byteLength).toBe(1_048_576)
		const fixture = await requested([{ id: 'child', node: leafAST, input }])
		expect(fixture.result.processed?.status).toBe('callChildren')
		expect(fixture.result.next).toHaveLength(1)
	})
	it('rejects an oversized combined resume envelope while individually fitting input and continuation never replay the callback', async () => {
		let calls = 0
		const input = 'i'.repeat(600_000)
		const continuation = 'c'.repeat(600_000)
		expect(new TextEncoder().encode(JSON.stringify(input)).byteLength).toBeLessThan(1_048_576)
		expect(new TextEncoder().encode(JSON.stringify(continuation)).byteLength).toBeLessThan(1_048_576)
		const parent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.string(),
			run: () => {
				calls += 1
				return { status: 'wait', duration: 1, continuation }
			},
		})
		const records: Record<string, unknown>[] = [admission(parentAST, input)]
		const host = family({ parents: { Parent: parent } }, records)
		const first = await drive(host, records, 'I1')
		expect(first.processed?.status).toBe('wait')
		records.push(admit(first.next[0]!, 'R1'))
		const second = await drive(host, records, 'R1')
		expect(second.processed).toEqual(failure('Node payload exceeds limit'))
		expect(calls).toBe(1)
	})
	it('rejects the complete child-return envelope rather than partially admitting individually fitting children', async () => {
		let calls = 0
		const input = 'é'.repeat(270_000)
		const parent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: () => {
				calls += 1
				return {
					status: 'callChildren',
					children: [
						{ id: 'one', node: leafAST, input },
						{ id: 'two', node: leafAST, input },
					],
					continuation: null,
				}
			},
		})
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const result = await drive(family({ parents: { Parent: parent } }, records), records, 'I1')
		expect(result.returned).toEqual(failure('Node payload exceeds limit'))
		expect(result.processed).toEqual(failure('Node payload exceeds limit'))
		expect(result.next).toEqual([])
		expect(calls).toBe(1)
	})
	it.each(['input', 'output', 'continuation', 'final'] as const)(
		'contains actual %s default expansion beyond the byte cap without producer replay',
		async (boundary) => {
			const expanded = 'é'.repeat(530_000)
			const contract = v.define<{ value?: string }, { value?: string }>(() => ({}), {
				schema: () => ({
					type: 'object',
					properties: { value: { type: 'string', default: expanded } },
					required: ['value'],
				}),
			})
			let calls = 0
			const parent = Node.from({
				input:
					boundary === 'input'
						? contract
						: v.define<{ value?: string }, { value?: string }>(() => ({}), { schema: () => ({}) }),
				output:
					boundary === 'output'
						? contract
						: v.define<{ value?: string }, { value?: string }>(() => ({}), { schema: () => ({}) }),
				continuation: contract,
				run: () => {
					calls += 1
					return boundary === 'continuation'
						? { status: 'wait', duration: 1, continuation: {} }
						: { status: 'success', value: {} }
				},
			})
			const records: Record<string, unknown>[] = [admission(parentAST, {})]
			const selected =
				boundary === 'final'
					? Node.sequence({
							input: v.define<{ value?: string }, { value?: string }>(() => ({}), { schema: () => ({}) }),
							output: contract,
							returns: Binding.literal({}),
						}).step('initialWork', parent, Binding.literal({}))
					: parent
			const host = family({ parents: { Parent: selected } }, records)
			let result = await drive(host, records, 'I1')
			if (boundary === 'final') {
				records.push(admit(result.next[0]!, 'P1'))
				result = await drive(host, records, 'P1')
				expect(result.processed).toEqual({ status: 'success', value: {} })
				records.push(admit(result.next[0]!, 'F1'))
				result = await drive(host, records, 'F1')
			}
			expect(result.processed).toEqual(
				failure(boundary === 'input' ? 'Node preparation failed' : 'Node payload exceeds limit'),
			)
			if (boundary !== 'input')
				expect(result.returned).toEqual(
					boundary === 'continuation'
						? { status: 'wait', duration: 1, continuation: {} }
						: { status: 'success', value: {} },
				)
			else expect(records[0]).not.toHaveProperty('returned')
			expect(calls).toBe(boundary === 'input' ? 0 : 1)
			expect(result.next).toEqual([])
		},
	)
	it('bounds evaluated input before validation and distinguishes absent/null child input after JSON roundtrip', async () => {
		let calls = 0
		const acceptsAbsence = Node.from({
			output: v.null(),
			run: (_context, invocation) => {
				calls += 1
				expect(invocation).not.toHaveProperty('input')
				return { status: 'success', value: null }
			},
		})
		const fixture = await requested([{ id: 'absent', node: leafAST }], acceptsAbsence)
		expect(fixture.result.next[0]?.stage).not.toHaveProperty('input')
		fixture.records.push(admit(fixture.result.next[0]!, 'C1'))
		expect((await drive(fixture.host, fixture.records, 'C1')).processed).toEqual({
			status: 'success',
			value: null,
		})
		expect(calls).toBe(1)
		const missing = await requested([{ id: 'missing', node: leafAST }])
		missing.records.push(admit(missing.result.next[0]!, 'C1'))
		await expect(
			InvocationHistory.compile(missing.host.context(['E1', 'missing']), missing.records, 'C1'),
		).rejects.toThrow(new TypeError('Invalid invocation history'))
		const invalid = await requested([{ id: 'null', node: leafAST, input: null }])
		invalid.records.push(admit(invalid.result.next[0]!, 'C1'))
		expect((await drive(invalid.host, invalid.records, 'C1')).prepared?.status).toBe('failure')
		const records: Record<string, unknown>[] = [admission(leafAST, 'a'.repeat(1_048_575))]
		const large = await drive(family({ leaves: { Leaf: leaf } }, records), records, 'I1')
		expect(large.prepared).toEqual(failure('Node preparation failed'))
		expect(large.returned).toBeNull()
	})
	it.each([
		{ status: 'callChildren', children: [], continuation: null },
		{
			status: 'callChildren',
			children: Array.from({ length: 11 }, (_, index) => ({ id: String(index), node: leafAST })),
			continuation: null,
		},
		{ status: 'callChildren', children: [{ id: ' ', node: leafAST }], continuation: null },
		{
			status: 'callChildren',
			children: [
				{ id: 'one', node: leafAST },
				{ id: 'one', node: leafAST },
			],
			continuation: null,
		},
		{
			status: 'callChildren',
			children: [{ id: 'one', node: { ...leafAST, selector: 'stable' } }],
			continuation: null,
		},
		{
			status: 'callChildren',
			children: [{ id: 'one', node: { type: 'sequence', output: true, returns: { bind: 'input' } } }],
			continuation: null,
		},
		{
			status: 'callChildren',
			children: [
				{
					id: 'one',
					node: {
						type: 'sequence',
						output: true,
						returns: { bind: 'literal', value: true },
						steps: [{ id: 'step', type: 'Missing' }],
					},
				},
			],
			continuation: null,
		},
		{
			status: 'callChildren',
			children: [
				{
					id: 'one',
					node: {
						type: 'sequence',
						output: { type: 'misspelled' },
						returns: { bind: 'literal', value: true },
					},
				},
			],
			continuation: null,
		},
		{
			status: 'callChildren',
			children: [
				{
					id: 'one',
					node: {
						type: 'sequence',
						output: true,
						returns: { bind: 'literal', value: true },
						definitions: {
							Cycle: {
								type: 'sequence',
								output: true,
								returns: { bind: 'literal', value: true },
								steps: [{ id: 'cycle', type: 'Cycle' }],
							},
						},
					},
				},
			],
			continuation: null,
		},
		{ status: 'callChildren', children: [{ id: 'one', node: leafAST, extra: 'private' }], continuation: null },
		{ status: 'callChildren', children: [{ id: 'one', node: leafAST }], continuation: null, extra: 'private' },
	])('keeps malformed authored request raw while settling a safe atomic failure %#', async (raw) => {
		const parent: unknown = Reflect.apply(Node.from, Node, [
			{ input: v.string(), output: v.string(), continuation: v.null(), run: () => raw },
		])
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const host = family({ parents: { Parent: parent } }, records)
		const result = await drive(host, records, 'I1')
		expect(result.returned).toEqual(raw)
		expect(result.processed).toEqual(failure())
		expect(result.next).toEqual([])
		const forged = [{ ...records[0], processed: checkpoint(raw) }]
		await expect(InvocationHistory.compile(host.context(['E1']), forged, 'I1')).rejects.toThrow(
			new TypeError('Invalid invocation history'),
		)
	})
	it('defaults child-call continuation once on a detached copy and rejects its own validator boundary', async () => {
		const contract = v.define<{ phase?: string }, { phase?: string }>(() => ({}), {
			schema: () => ({
				type: 'object',
				properties: { phase: { type: 'string', default: 'ready' } },
				required: ['phase'],
			}),
		})
		for (const continuation of [{}, { phase: 1 }]) {
			const raw = { status: 'callChildren', children: [{ id: 'one', node: leafAST }], continuation }
			const parent: unknown = Reflect.apply(Node.from, Node, [
				{ input: v.string(), output: v.string(), continuation: contract, run: () => raw },
			])
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const host = family({ parents: { Parent: parent } }, records)
			const result = await drive(host, records, 'I1')
			expect(result.returned).toEqual(raw)
			if ('phase' in continuation)
				expect(result.processed).toEqual({
					status: 'failure',
					error: { code: 'validation', boundary: 'continuation', message: 'Node validation failed' },
				})
			else
				expect(result.processed).toEqual({
					status: 'callChildren',
					children: [{ id: 'one', node: leafAST, run: ['E1', 'one'] }],
					continuation: { phase: 'ready' },
				})
		}
	})
	it.each(
		['a', 'é', '😀'].flatMap((character) =>
			(['input', 'return'] as const).map((channel) => ({ character, channel })),
		),
	)(
		'measures exact $channel compact UTF-8 bytes including punctuation for $character',
		async ({ character, channel }) => {
			const cap = 1_048_576
			const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength

			const envelope = (value: string) =>
				channel === 'input' ? { type: 'start', input: value } : { status: 'success', value }
			const overhead = bytes(envelope(''))
			const width = bytes(character) - 2
			const length = Math.floor((cap - overhead) / width)
			const exact = character.repeat(length) + 'a'.repeat(cap - overhead - length * width)
			expect(bytes(envelope(exact))).toBe(cap)
			for (const extra of ['', 'a']) {
				let calls = 0
				const parent = Node.from({
					input: v.string(),
					output: v.string(),
					run: () => {
						calls += 1
						return { status: 'success', value: channel === 'return' ? exact + extra : 'done' }
					},
				})
				const records: Record<string, unknown>[] = [
					admission(parentAST, channel === 'input' ? exact + extra : 'small'),
				]
				const result = await drive(family({ parents: { Parent: parent } }, records), records, 'I1')
				expect(result.processed?.status).toBe(extra === '' ? 'success' : 'failure')
				expect(calls).toBe(channel === 'input' && extra !== '' ? 0 : 1)
				if (extra !== '') expect(result.processed).toEqual(failure('Node payload exceeds limit'))
			}
		},
	)
})
