import type { ValidationError } from '@gorchestra/schema'
import { v } from 'valleyed'

import { childRequestsPipe, nodeReferencePipe, pinnedNodeReferencePipe, strictObjectPipe } from '../protocol/shared.js'
import type { ContractSchema, ExecutionFailure, FailureDetails, SettledNodeOutcome } from './types.js'

const unknownValuePipe = v.any<unknown>()
const successOutcomePipe = v
	.custom<Record<string, unknown>>(
		(value) => typeof value === 'object' && value !== null && Object.hasOwn(value, 'value'),
		'Missing success payload',
	)
	.pipe(strictObjectPipe({ status: v.eq('success'), value: unknownValuePipe }))
const domainErrorOutcomePipe = v
	.custom<Record<string, unknown>>(
		(value) => typeof value === 'object' && value !== null && Object.hasOwn(value, 'error'),
		'Missing error payload',
	)
	.pipe(strictObjectPipe({ status: v.eq('error'), error: unknownValuePipe }))
const failureOutcomePipe = strictObjectPipe({ status: v.eq('failure'), error: unknownValuePipe })
const waitPausePipe = strictObjectPipe({ type: v.eq('wait') })
const schedulePausePipe = strictObjectPipe({
	type: v.eq('schedule'),
	duration: v.number().pipe(v.gt(0), v.lt(Infinity)),
})
const callPausePipe = strictObjectPipe({ type: v.eq('call'), children: unknownValuePipe })
const pauseVariantPipe = v.discriminate((pause) => pause.type, {
	wait: waitPausePipe,
	schedule: schedulePausePipe,
	call: callPausePipe,
})
const pauseOutcomePipe = v
	.custom<Record<string, unknown>>(
		(value) =>
			typeof value === 'object' &&
			value !== null &&
			Object.hasOwn(value, 'continuation') &&
			Object.hasOwn(value, 'pause') &&
			Reflect.ownKeys(value).every((key) => key === 'status' || key === 'continuation' || key === 'pause'),
		'Missing pause payload',
	)
	.pipe(
		strictObjectPipe({
			status: v.eq('pause'),
			continuation: unknownValuePipe,
			pause: unknownValuePipe,
		}),
	)

export function executionFailure(phase: 'prepare' | 'execute' | 'settle'): ExecutionFailure {
	return { status: 'failure', error: { code: 'execution', phase } }
}

export function unsupportedOutcome(phase: 'execute' | 'settle' = 'settle'): ExecutionFailure {
	return executionFailure(phase)
}

function validationFailure(
	boundary: 'input' | 'output' | 'error' | 'continuation',
	errors: ValidationError[],
): ExecutionFailure {
	return { status: 'failure', error: { code: 'validation', boundary, errors } }
}

export function settleOutcome<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
>(
	raw: unknown,
	outputSchema: Output,
	errorSchema: Error | undefined,
	continuationSchema: Continuation | undefined,
): SettledNodeOutcome<Output, Error, Continuation> {
	if (typeof raw !== 'object' || raw === null || !('status' in raw)) return unsupportedOutcome()
	const outcome = raw as Record<string, unknown>
	switch (outcome.status) {
		case 'success': {
			if (!v.validate(successOutcomePipe, raw).valid) return unsupportedOutcome()
			return settlePayload('output', outputSchema, outcome.value) as SettledNodeOutcome<
				Output,
				Error,
				Continuation
			>
		}
		case 'error': {
			if (errorSchema === undefined || !v.validate(domainErrorOutcomePipe, raw).valid) return unsupportedOutcome()
			return settlePayload('error', errorSchema, outcome.error) as SettledNodeOutcome<Output, Error, Continuation>
		}
		case 'failure':
			return v.validate(failureOutcomePipe, raw).valid && isFailureDetails(outcome.error)
				? (raw as ExecutionFailure)
				: unsupportedOutcome()
		case 'pause':
			if (continuationSchema === undefined || !v.validate(pauseOutcomePipe, raw).valid)
				return unsupportedOutcome()
			return settlePause<Output, Error, Continuation>(outcome, continuationSchema)
		default:
			return unsupportedOutcome()
	}
}

function settlePayload(
	boundary: 'output' | 'error',
	schema: ContractSchema,
	value: unknown,
): { status: 'success'; value: unknown } | { status: 'error'; error: unknown } | ExecutionFailure {
	const result = schema.validate(value)
	if (!result.valid) return validationFailure(boundary, result.errors)
	switch (boundary) {
		case 'output':
			return { status: 'success', value: result.value }
		case 'error':
			return { status: 'error', error: result.value }
		default:
			throw new Error('Unsupported Node payload boundary')
	}
}

function settlePause<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
>(
	outcome: Record<string, unknown>,
	continuationSchema: ContractSchema,
): SettledNodeOutcome<Output, Error, Continuation> {
	const continuation = continuationSchema.validate(outcome.continuation)
	if (!continuation.valid) return validationFailure('continuation', continuation.errors)
	const pause = v.validate(pauseVariantPipe, outcome.pause)
	if (!pause.valid) return unsupportedOutcome()
	switch (pause.value.type) {
		case 'wait':
		case 'schedule':
			return {
				status: 'pause',
				continuation: continuation.value,
				pause: pause.value,
			} as SettledNodeOutcome<Output, Error, Continuation>
		case 'call': {
			const children = v.validate(childRequestsPipe, pause.value.children)
			if (!children.valid) return unsupportedOutcome()
			return {
				status: 'pause',
				continuation: continuation.value,
				pause: { type: 'call', children: children.value },
			} as SettledNodeOutcome<Output, Error, Continuation>
		}
		default:
			return unsupportedOutcome()
	}
}

function isFailureDetails(value: unknown): value is FailureDetails {
	if (typeof value !== 'object' || value === null || !('code' in value)) return false
	switch (value.code) {
		case 'validation':
			return v.validate(
				strictObjectPipe({
					code: v.eq('validation'),
					boundary: v.in(['input', 'output', 'error', 'continuation']),
					errors: v.array(
						strictObjectPipe({
							path: v.array(v.or([v.string(), v.number()])),
							messages: v.array(v.string()),
						}),
					),
				}),
				value,
			).valid
		case 'execution':
			return v.validate(
				strictObjectPipe({ code: v.eq('execution'), phase: v.in(['prepare', 'execute', 'settle']) }),
				value,
			).valid
		case 'child-duplicate':
			return v.validate(strictObjectPipe({ code: v.eq('child-duplicate'), keys: v.array(v.string()) }), value)
				.valid
		case 'child-resolution':
			return v.validate(
				strictObjectPipe({
					code: v.eq('child-resolution'),
					failures: v.array(
						strictObjectPipe({ key: v.string(), node: nodeReferencePipe, cause: v.any<unknown>() }),
					),
				}),
				value,
			).valid
		case 'resolution':
			return v.validate(
				strictObjectPipe({ code: v.eq('resolution'), node: pinnedNodeReferencePipe, cause: v.any<unknown>() }),
				value,
			).valid
		case 'interrupted':
			return v.validate(strictObjectPipe({ code: v.eq('interrupted') }), value).valid
		default:
			return false
	}
}
