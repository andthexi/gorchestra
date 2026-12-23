import { v } from 'valleyed'

import { Node } from '@gorchestra/nodes'
import type {
	ExecutionContext,
	RawNodeOutcome,
	SettledNodeOutcome,
	SettlementContext,
	TerminalNodeOutcome,
} from '@gorchestra/nodes'

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('exposes prepare, execute and settle through the package facade', async () => {
		let authoredEffects = 0
		const input = v.string().pipe((value) => value.length)
		const output = v.string().pipe(Number)
		const node = Node.from({
			input,
			output,
			run: (context: ExecutionContext<number>) => {
				authoredEffects += 1
				return { status: 'success', value: context.getInput().toFixed() }
			},
		})

		const prepared = node.prepare({ getInput: () => 'four' })
		expect(prepared).toEqual({ status: 'success', input: 4 })
		if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected prepared input')
		expect(authoredEffects).toBe(0)

		const executionContext: ExecutionContext<number> = {
			getInput: () => prepared.input,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		const executed: RawNodeOutcome<typeof output, undefined, undefined> = await node.execute(executionContext)
		expect(executed).toEqual({ status: 'success', value: '4' })
		expect(authoredEffects).toBe(1)

		const settlementContext: SettlementContext = { getOutput: () => executed }
		const settled: SettledNodeOutcome<typeof output, undefined, undefined> = node.settle(settlementContext)
		const terminal: TerminalNodeOutcome<typeof output, undefined> = settled
		expect(terminal).toEqual({ status: 'success', value: 4 })
		expect(authoredEffects).toBe(1)
	})
}
