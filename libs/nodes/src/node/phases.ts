import { PipeError, v, type PipeCompiledFn, type PipeOutput } from 'valleyed'

import { executionFailure, settleOutcome, unsupportedOutcome, validationFailureDetails } from './outcomes.js'
import type {
	ContractPipe,
	ExecutionContext,
	NodeDefinition,
	PreparedNodeInput,
	PreparationContext,
	RawNodeOutcome,
	SettledNodeOutcome,
	SettlementContext,
} from './types.js'

export function prepareNodeInput<InputPipe extends ContractPipe | undefined>(
	compiledInput: PipeCompiledFn<InputPipe & ContractPipe> | undefined,
	context: PreparationContext,
): PreparedNodeInput<InputPipe> {
	if (!compiledInput) return { status: 'success' } as PreparedNodeInput<InputPipe>
	try {
		const parsed = compiledInput(context.getInput())
		if (parsed instanceof PipeError)
			return {
				status: 'failure',
				error: validationFailureDetails('input', parsed),
			} as PreparedNodeInput<InputPipe>
		return { status: 'success', input: parsed } as PreparedNodeInput<InputPipe>
	} catch {
		return {
			status: 'failure',
			error: executionFailure('prepare'),
		} as PreparedNodeInput<InputPipe>
	}
}

export async function executeNode<
	OutputPipe extends ContractPipe,
	InputPipe extends ContractPipe | undefined,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	runDefinition: NodeDefinition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>['run'],
	context: ExecutionContext<InputPipe extends ContractPipe ? PipeOutput<InputPipe> : undefined, ContinuationPipe>,
): Promise<RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>> {
	try {
		const authored = await runDefinition(context)
		if (typeof authored !== 'object' || authored === null) return unsupportedOutcome('execute')
		switch (authored.status) {
			case 'success':
			case 'error':
			case 'failure':
			case 'pause':
				return authored
			default:
				return unsupportedOutcome('execute')
		}
	} catch {
		return { status: 'failure', error: executionFailure('execute') }
	}
}

export function settleNode<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	context: SettlementContext,
	compiledOutput: PipeCompiledFn<OutputPipe>,
	compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
): SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	try {
		return settleOutcome(context.getOutput(), compiledOutput, compiledError, compiledContinuation)
	} catch {
		return { status: 'failure', error: executionFailure('settle') }
	}
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('prepares transformed input and reports validation or execution failures', () => {
		const input = v.string().pipe((value) => value.trim())
		const compiledInput = v.compile(input)
		expect(prepareNodeInput<typeof input>(compiledInput, { getInput: () => '  ready  ' })).toEqual({
			status: 'success',
			input: 'ready',
		})
		expect(prepareNodeInput<typeof input>(compiledInput, { getInput: () => 3 })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'input', issues: [{ message: 'is not a string' }] },
		})
		expect(
			prepareNodeInput<typeof input>(compiledInput, {
				getInput: () => {
					throw new Error('failed')
				},
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'prepare' },
		})
		expect(prepareNodeInput<undefined>(undefined, { getInput: () => 'ignored' })).toEqual({ status: 'success' })
	})

	it('executes callbacks unbound and maps exceptions or malformed outcomes', async () => {
		const output = v.undefined()
		expect(v.compile(output)(undefined)).toBeUndefined()
		const context = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' as const }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		const run = function (this: unknown) {
			expect(this).toBeUndefined()
			return { status: 'success', value: undefined } as const
		}
		expect(await executeNode<typeof output, undefined, undefined, undefined>(run, context)).toEqual({
			status: 'success',
			value: undefined,
		})
		expect(
			await executeNode<typeof output, undefined, undefined, undefined>(() => {
				throw new Error('failed')
			}, context),
		).toEqual({ status: 'failure', error: { code: 'execution', phase: 'execute' } })
		expect(
			await executeNode<typeof output, undefined, undefined, undefined>(
				(() => null) as unknown as NodeDefinition<typeof output, undefined, undefined, undefined>['run'],
				context,
			),
		).toEqual({ status: 'failure', error: { code: 'execution', phase: 'execute' } })
	})

	it('settles transformed outcomes and contains context exceptions', () => {
		const output = v.string().pipe(Number)
		const compiled = v.compile(output)
		expect(
			settleNode({ getOutput: () => ({ status: 'success', value: '42' }) }, compiled, undefined, undefined),
		).toEqual({ status: 'success', value: 42 })
		expect(
			settleNode(
				{
					getOutput: () => {
						throw new Error('failed')
					},
				},
				compiled,
				undefined,
				undefined,
			),
		).toEqual({ status: 'failure', error: { code: 'execution', phase: 'settle' } })
	})
}
