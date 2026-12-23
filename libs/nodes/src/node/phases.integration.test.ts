import { s } from '@gorchestra/schema-language'
import { expect, it } from 'vitest'

import { Node } from './index.js'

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
	const prepared = node.prepare({ getInput: () => 'start-' })
	expect(prepared).toEqual({ status: 'success', input: 'start-' })
	const context = {
		getInput: () => (prepared.status === 'success' && 'input' in prepared ? prepared.input : 'missing'),
		getTurn: () => ({ type: 'start' as const }),
		getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
	}
	const raw = await node.execute(context)
	expect(raw).toEqual({ status: 'pause', continuation: 'resume', pause: { type: 'wait' } })
	expect(node.settle({ getOutput: () => raw })).toEqual(raw)
	expect(effects).toBe(1)
})

it('settles scheduled and keyed child pauses without transforming continuation values', async () => {
	const continuation = s.string()
	const child = { node: { source: 'source', package: 'pkg', node: 'entry' } }
	const node = Node.from({
		output: s.string(),
		continuation,
		run: (context) =>
			context.getTurn().type === 'start'
				? { status: 'pause', continuation: 'resume', pause: { type: 'schedule', duration: 250 } }
				: { status: 'pause', continuation: 'resume', pause: { type: 'call', children: { child } } },
	})
	const context = {
		getInput: () => undefined,
		getTurn: () => ({ type: 'start' as const }),
		getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
	}
	const scheduled = await node.execute(context)
	expect(node.settle({ getOutput: () => scheduled })).toEqual({
		status: 'pause',
		continuation: 'resume',
		pause: { type: 'schedule', duration: 250 },
	})
	const called = { status: 'pause', continuation: 'resume', pause: { type: 'call', children: { child } } }
	expect(node.settle({ getOutput: () => called })).toEqual(called)
})
