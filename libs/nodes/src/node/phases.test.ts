import { s } from '@gorchestra/schema-language'
import { expect, it, vi } from 'vitest'

import type { ChildRequest } from '../protocol/index.js'
import { Node } from './index.js'
import type { ExecutionFailure } from './index.js'

const pending = () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } })

it('covers prepare, execute and settle as distinct Node phases', async () => {
	let effects = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		continuation: s.string(),
		run: (context) => {
			effects += 1
			const turn = context.getTurn()
			return turn.type === 'start'
				? { status: 'pause', continuation: 'resume', pause: { type: 'wait' } }
				: { status: 'success', value: context.getInput() + turn.continuation }
		},
	})
	const prepared = await node.prepare('start-')
	if (prepared.status !== 'success') throw new Error('Expected prepared input')
	const raw = await node.execute({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: pending,
	})
	expect(raw).toEqual({ status: 'pause', continuation: 'resume', pause: { type: 'wait' } })
	const settled = await node.settle(raw)
	if (settled.status !== 'pause') throw new Error('Expected pause')
	expect(settled).toEqual(raw)
	const resumed = await node.execute({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'resume', continuation: settled.continuation }),
		getChildOutcome: pending,
	})
	expect(await node.settle(resumed)).toEqual({ status: 'success', value: 'start-resume' })
	expect(effects).toBe(2)
})

it('settles scheduled and keyed child pauses while preserving continuations and request identity', async () => {
	const child = { node: { source: 'source', package: 'pkg', node: 'entry' }, input: undefined }
	const pinned = { node: { source: 'source', package: 'pkg', node: 'entry', version: 'v1' } }
	const node = Node.from({ continuation: s.string(), run: () => ({ status: 'success' }) })
	const scheduled = { status: 'pause', continuation: 'resume', pause: { type: 'schedule', duration: 250 } }
	expect(await node.settle(scheduled)).toEqual(scheduled)
	const called = { status: 'pause', continuation: 'resume', pause: { type: 'call', children: { child, pinned } } }
	const result = await node.settle(called)
	if (result.status !== 'pause' || result.pause.type !== 'call') throw new Error('Expected call pause')
	expect(result.pause).toBe(called.pause)
	expect(result.pause.children.child).toBe(child)
	expect(result.pause.children.pinned).toBe(pinned)
	expect(Object.hasOwn(result.pause.children.child!, 'input')).toBe(true)
	expect(Object.hasOwn(result.pause.children.pinned!, 'input')).toBe(false)
	expect(Object.hasOwn(result.pause.children.child!.node, 'selector')).toBe(false)
})

it('allows all pause kinds and payloadless resume without a continuation Schema', async () => {
	let effects = 0
	const node = Node.from({
		run: (context) => {
			effects += 1
			return context.getTurn().type === 'start'
				? { status: 'pause', pause: { type: 'wait' } }
				: { status: 'success' }
		},
	})
	const start = await node.execute({
		getInput: () => undefined,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: pending,
	})
	expect(await node.settle(start)).toEqual({ status: 'pause', pause: { type: 'wait' } })
	const resumed = await node.execute({
		getInput: () => undefined,
		getTurn: () => ({ type: 'resume' }),
		getChildOutcome: pending,
	})
	expect(await node.settle(resumed)).toEqual({ status: 'success' })
	for (const pause of [
		{ type: 'wait' },
		{ type: 'schedule', duration: 1 },
		{ type: 'call', children: { child: { node: { source: 's', package: 'p', node: 'n' } } } },
	]) {
		const raw = { status: 'pause', pause }
		expect(await node.settle(raw)).toBe(raw)
	}
	expect(effects).toBe(2)
})

it('preserves framework failures and rejects malformed details, payload envelopes and pause variants', async () => {
	const node = Node.from({ run: () => ({ status: 'success' }) })
	const actual: ExecutionFailure = {
		status: 'failure',
		error: {
			code: 'validation',
			boundary: 'output',
			errors: [{ path: ['items', 0, 'literal.key'], messages: ['first', 'duplicate', 'duplicate'] }],
		},
	}
	expect(await node.settle(actual)).toBe(actual)
	const failureNode = Node.from({ run: () => actual })
	const rawFailure = await failureNode.execute({
		getInput: () => undefined,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: pending,
	})
	expect(rawFailure).toBe(actual)
	expect(await failureNode.settle(rawFailure)).toBe(actual)
	const references: ChildRequest['node'][] = [
		{ source: 'local', package: 'pkg', node: 'child' },
		{ source: 'local', package: 'pkg', node: 'child', version: '1.0.0' },
	]
	for (const reference of references) {
		const childFailure: ExecutionFailure = {
			status: 'failure',
			error: {
				code: 'child-resolution',
				failures: [{ key: 'child', node: reference, cause: { code: 'not-found', target: 'node' } }],
			},
		}
		expect(await node.settle(childFailure)).toBe(childFailure)
	}
	const invalid: unknown[] = [
		null,
		undefined,
		false,
		[],
		'success',
		{},
		{ status: 'future' },
		{ status: 'success', extra: true },
		{ status: 'error', extra: true },
		{ status: 'failure' },
		{ status: 'failure', error: { code: 'future' } },
		{ status: 'failure', error: { code: 'execution', phase: 'settle', extra: true } },
		{ status: 'failure', error: { code: 'validation', boundary: 'output' } },
		{ status: 'failure', error: { code: 'validation', boundary: 'output', errors: [], extra: true } },
		{
			status: 'failure',
			error: { code: 'validation', boundary: 'output', errors: [{ path: [false], messages: ['bad'] }] },
		},
		{ status: 'failure', error: {}, extra: true },
		{ status: 'pause' },
		{ status: 'pause', pause: null },
		{ status: 'pause', pause: { type: 'later' } },
		{ status: 'pause', pause: { type: 'wait', extra: true } },
		{ status: 'pause', pause: { type: 'wait', duration: 1 } },
		{ status: 'pause', pause: { type: 'schedule', duration: 0 } },
		{ status: 'pause', pause: { type: 'schedule', duration: Infinity } },
		{ status: 'pause', pause: { type: 'schedule', duration: 1, children: {} } },
		{ status: 'pause', pause: { type: 'call' } },
		{ status: 'pause', pause: { type: 'call', children: {}, duration: 1 } },
		{ status: 'pause', pause: { type: 'wait' }, extra: true },
		Object.create({ status: 'success' }),
	]
	for (const raw of invalid)
		expect(await node.settle(raw)).toEqual({ status: 'failure', error: { code: 'execution', phase: 'settle' } })
	const output = s.string()
	const calls = vi.spyOn(output, 'validateAsync')
	const declared = Node.from({ output, run: () => ({ status: 'success', value: 'unused' }) })
	expect(await declared.settle({ status: 'success', value: 'valid', extra: true })).toEqual({
		status: 'failure',
		error: { code: 'execution', phase: 'settle' },
	})
	expect(calls).not.toHaveBeenCalled()
})

it('turns a refused child-request protocol into a settle execution failure', async () => {
	const node = Node.from({ run: () => ({ status: 'success' }) })
	expect(await node.settle({ status: 'pause', pause: { type: 'call', children: {} } })).toEqual({
		status: 'failure',
		error: { code: 'execution', phase: 'settle' },
	})
})
