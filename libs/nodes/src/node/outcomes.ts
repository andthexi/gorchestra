import { PipeError, v, type PipeCompiledFn, type PipeOutput } from 'valleyed'

import { childRequestsPipe, nodeReferencePipe, pinnedNodeReferencePipe, strictObjectPipe } from '../protocol/index.js'
import type { ContractPipe, DomainError, ExecutionFailure, FailureDetails, SettledNodeOutcome } from './types.js'

const unknownValuePipe = v.any<unknown>()

const successOutcomePipe = strictObjectPipe({ status: v.eq('success'), value: unknownValuePipe })
const domainErrorOutcomePipe = strictObjectPipe({ status: v.eq('error'), error: unknownValuePipe })
const failureOutcomePipe = strictObjectPipe({ status: v.eq('failure'), error: unknownValuePipe })
const waitPausePipe = strictObjectPipe({ type: v.eq('wait') })
const schedulePausePipe = strictObjectPipe({
	type: v.eq('schedule'),
	duration: v.number().pipe(v.gt(0), v.lt(Infinity)),
})
const callPausePipe = strictObjectPipe({ type: v.eq('call'), children: unknownValuePipe })
const pauseVariantPipe = v.or([waitPausePipe, schedulePausePipe, callPausePipe])
const pauseOutcomePipe = strictObjectPipe({
	status: v.eq('pause'),
	continuation: unknownValuePipe,
	pause: unknownValuePipe,
})
const validationFailureDetailsPipe = strictObjectPipe({
	code: v.eq('validation'),
	boundary: v.in(['input', 'output', 'error', 'continuation']),
	issues: v.array(
		strictObjectPipe({
			path: v.optional(v.string()),
			message: v.string(),
		}),
	),
})
const executionFailureDetailsPipe = strictObjectPipe({
	code: v.eq('execution'),
	phase: v.in(['prepare', 'execute', 'settle']),
})
const childDuplicateFailureDetailsPipe = strictObjectPipe({ code: v.eq('child-duplicate'), keys: v.array(v.string()) })
const resolutionErrorPipe = v.or([
	strictObjectPipe({
		code: v.eq('validation'),
		messages: v.array(strictObjectPipe({ path: v.optional(v.string()), message: v.string() })),
	}),
	strictObjectPipe({ code: v.eq('not-found'), target: v.in(['source', 'package', 'node']) }),
	strictObjectPipe({ code: v.eq('acquisition'), message: v.string() }),
])
const childResolutionFailureDetailsPipe = strictObjectPipe({
	code: v.eq('child-resolution'),
	failures: v.array(
		strictObjectPipe({
			key: v.string(),
			node: nodeReferencePipe,
			cause: resolutionErrorPipe,
		}),
	),
})
const resolutionFailureDetailsPipe = strictObjectPipe({
	code: v.eq('resolution'),
	node: pinnedNodeReferencePipe,
	cause: resolutionErrorPipe,
})
const interruptedFailureDetailsPipe = strictObjectPipe({ code: v.eq('interrupted') })

export function unsupportedOutcome(phase: 'execute' | 'settle' = 'settle'): ExecutionFailure {
	return { status: 'failure', error: executionFailure(phase) }
}

export function executionFailure(phase: 'prepare' | 'execute' | 'settle') {
	return { code: 'execution', phase } as const
}

export function validationFailureDetails(
	boundary: 'input' | 'output' | 'error' | 'continuation',
	error: PipeError,
): FailureDetails {
	return {
		code: 'validation',
		boundary,
		issues: error.messages.map(({ path, message }) => (path === undefined ? { message } : { path, message })),
	}
}

function validationFailure(
	boundary: 'input' | 'output' | 'error' | 'continuation',
	error: PipeError,
): ExecutionFailure {
	return { status: 'failure', error: validationFailureDetails(boundary, error) }
}

export function settleOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	raw: unknown,
	compiledOutput: PipeCompiledFn<OutputPipe>,
	compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
): SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	if (typeof raw !== 'object' || raw === null || !('status' in raw)) return unsupportedOutcome()
	const outcome = raw as Record<string, unknown>
	switch (outcome.status) {
		case 'success': {
			if (!v.validate(successOutcomePipe, raw).valid || !('value' in outcome)) return unsupportedOutcome()
			const parsed = compiledOutput(outcome.value)
			if (parsed instanceof PipeError) return validationFailure('output', parsed)
			return { status: 'success', value: parsed }
		}
		case 'error':
			return settleDomainError(raw, outcome, compiledError) as SettledNodeOutcome<
				OutputPipe,
				ErrorPipe,
				ContinuationPipe
			>
		case 'failure':
			return settleFailure(raw, outcome)
		case 'pause':
			return settlePause(raw, outcome, compiledContinuation)
		default:
			return unsupportedOutcome()
	}
}

function settlePause<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
): SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	if (!compiledContinuation || !v.validate(pauseOutcomePipe, raw).valid) return unsupportedOutcome()
	if (!('continuation' in outcome) || !('pause' in outcome)) return unsupportedOutcome()
	const parsed = compiledContinuation(outcome.continuation)
	if (parsed instanceof PipeError) return validationFailure('continuation', parsed)
	if (typeof outcome.pause !== 'object' || outcome.pause === null) return unsupportedOutcome()
	const validatedPause = v.validate(pauseVariantPipe, outcome.pause)
	if (!validatedPause.valid) return unsupportedOutcome()
	switch (validatedPause.value.type) {
		case 'wait':
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'wait' },
			} as SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		case 'schedule':
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'schedule', duration: validatedPause.value.duration },
			} as SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		case 'call': {
			const children = v.validate(childRequestsPipe, validatedPause.value.children)
			if (!children.valid) return unsupportedOutcome()
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'call', children: children.value },
			} as SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		}
		default:
			return unsupportedOutcome()
	}
}

function settleDomainError<ErrorPipe extends ContractPipe | undefined>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined,
): DomainError<PipeOutput<ErrorPipe & ContractPipe>> | ExecutionFailure {
	if (!compiledError || !v.validate(domainErrorOutcomePipe, raw).valid || !('error' in outcome))
		return unsupportedOutcome()
	const parsed = compiledError(outcome.error)
	if (parsed instanceof PipeError) return validationFailure('error', parsed)
	return { status: 'error', error: parsed }
}

function settleFailure(raw: object, outcome: Record<string, unknown>): ExecutionFailure {
	return v.validate(failureOutcomePipe, raw).valid && isFailureDetails(outcome.error)
		? (raw as ExecutionFailure)
		: unsupportedOutcome()
}

function isFailureDetails(value: unknown): value is FailureDetails {
	if (typeof value !== 'object' || value === null || !('code' in value)) return false
	switch (value.code) {
		case 'validation':
			return v.validate(validationFailureDetailsPipe, value).valid
		case 'execution':
			return v.validate(executionFailureDetailsPipe, value).valid
		case 'child-duplicate':
			return v.validate(childDuplicateFailureDetailsPipe, value).valid
		case 'child-resolution':
			return v.validate(childResolutionFailureDetailsPipe, value).valid
		case 'resolution':
			return v.validate(resolutionFailureDetailsPipe, value).valid
		case 'interrupted':
			return v.validate(interruptedFailureDetailsPipe, value).valid
		default:
			return false
	}
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('settles output and error Pipes into transformed outcomes', () => {
		const output = v.string().pipe(Number)
		const error = v.string().pipe((message) => message.toUpperCase())
		expect(settleOutcome({ status: 'success', value: '42' }, v.compile(output), undefined, undefined)).toEqual({
			status: 'success',
			value: 42,
		})
		expect(
			settleOutcome({ status: 'error', error: 'bad' }, v.compile(output), v.compile(error), undefined),
		).toEqual({
			status: 'error',
			error: 'BAD',
		})
	})

	it('settles continuations once and rejects malformed payloads safely', () => {
		let transforms = 0
		const continuation = v.string().pipe((value) => {
			transforms += 1
			return value.length
		})
		const output = v.undefined()
		expect(
			settleOutcome(
				{ status: 'pause', continuation: 'resume', pause: { type: 'wait' } },
				v.compile(output),
				undefined,
				v.compile(continuation),
			),
		).toEqual({ status: 'pause', continuation: 6, pause: { type: 'wait' } })
		expect(transforms).toBe(1)
		expect(
			settleOutcome(
				{ status: 'success', value: undefined, extra: true },
				v.compile(output),
				undefined,
				undefined,
			),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
	})

	it('accepts only recognized failure details', () => {
		const output = v.undefined()
		expect(
			settleOutcome(
				{ status: 'failure', error: { code: 'interrupted' } },
				v.compile(output),
				undefined,
				undefined,
			),
		).toEqual({ status: 'failure', error: { code: 'interrupted' } })
		expect(
			settleOutcome(
				{ status: 'failure', error: { code: 'execution', phase: 'unknown' } },
				v.compile(output),
				undefined,
				undefined,
			),
		).toEqual({ status: 'failure', error: { code: 'execution', phase: 'settle' } })
	})
}
