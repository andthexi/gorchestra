import { PipeError, v } from 'valleyed'

import type { HistoryContext } from './history'
import { validateInvocations, validateChildren, validateWait, validateFailure } from './invocation'
import { Registry } from './registry'

const validateContext = v.compile(
	v.object({
		registry: v.custom<Registry>((value) => value instanceof Registry, 'Invalid Registry'),
		getChildResult: v.custom<HistoryContext['getChildResult']>(
			(value) => typeof value === 'function',
			'Invalid child-result lookup',
		),
	}),
)

export function jsonIdentity(value: unknown): string | undefined {
	return JSON.stringify(value, (_key, entry: unknown) => {
		if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return entry
		return Object.fromEntries(
			Object.keys(entry)
				.sort()
				.map((key) => [key, Reflect.get(entry, key)]),
		)
	})
}

export function captureHistory(context: HistoryContext, invocations: unknown, currentInvocationId: string) {
	let records
	let capturedContext: HistoryContext
	try {
		const snapshot: unknown = structuredClone(invocations)
		const parsed = validateInvocations(snapshot)
		const parsedContext = validateContext(context)
		if (parsed instanceof PipeError || parsedContext instanceof PipeError)
			throw new TypeError('Invalid invocation history')
		records = parsed
		capturedContext = {
			registry: parsedContext.registry,
			getChildResult: parsedContext.getChildResult.bind(context),
		}
		validateRecords(records, currentInvocationId)
	} catch {
		throw new TypeError('Invalid invocation history')
	}

	return { records, capturedContext }
}

function validateSettlement(record: Exclude<ReturnType<typeof validateInvocations>, PipeError>[number]) {
	const prepared = 'prepared' in record ? record.prepared?.outcome : undefined
	const returned = record.returned?.outcome
	const processed = record.processed?.outcome
	if (returned !== undefined && record.turn.type === 'start' && prepared?.status !== 'success')
		throw new TypeError('Invalid invocation history')
	if (processed === undefined) return
	if (prepared?.status === 'failure') {
		validateFailureIdentity(processed, prepared.error)
		return
	}
	if (returned === undefined) {
		validateFailureIdentity(processed, { code: 'interruption', message: 'Invocation interrupted' })
		return
	}
	if (processed.status !== 'failure' && processed.status !== returned.status)
		throw new TypeError('Invalid invocation history')
	switch (processed.status) {
		case 'wait': {
			const wait = validateWait(returned)
			if (wait instanceof PipeError || wait.duration !== processed.duration)
				throw new TypeError('Invalid invocation history')
			break
		}
		case 'callChildren':
			validateChildProjection(record.run, returned, processed)
			break
		case 'failure': {
			if (processed.error.code !== 'interruption') break
			validateFailureIdentity(returned, processed.error)
			break
		}
		case 'success':
		case 'error':
			break
		default:
			throw new TypeError('Invalid invocation history')
	}
}
function validateChildProjection(
	run: readonly string[],
	returned: unknown,
	processed: Exclude<ReturnType<typeof validateInvocations>, PipeError>[number]['processed'] extends infer P
		? NonNullable<P> extends { outcome: infer O }
			? Extract<O, { status: 'callChildren' }>
			: never
		: never,
) {
	const call = validateChildren(returned)
	if (call instanceof PipeError || call.children.length !== processed.children.length)
		throw new TypeError('Invalid invocation history')
	for (const [index, child] of processed.children.entries()) {
		if (
			jsonIdentity({ id: child.id, node: child.node, input: child.input }) !==
				jsonIdentity(call.children[index]) ||
			JSON.stringify(child.run) !== JSON.stringify([...run, child.id])
		)
			throw new TypeError('Invalid invocation history')
	}
}

function validateRecords(
	records: Exclude<ReturnType<typeof validateInvocations>, PipeError>,
	currentInvocationId: string,
) {
	const ids = new Set<string>()
	const runs = new Set<string>()
	for (const record of records) {
		if (ids.has(record.id)) throw new TypeError('Invalid invocation history')
		ids.add(record.id)
		if (record.stage.type === 'initial' && record.turn.type === 'start') {
			const key = JSON.stringify(record.run)
			if (record.scope.length !== 0 || runs.has(key)) throw new TypeError('Invalid invocation history')
			runs.add(key)
		}

		validateSettlement(record)
	}
	if (!ids.has(currentInvocationId) || records.some((record) => !runs.has(JSON.stringify(record.run))))
		throw new TypeError('Invalid invocation history')
}

function validateFailureIdentity(value: unknown, error: { code: string; message: string; boundary?: string }) {
	const failure = validateFailure(value)
	if (
		failure instanceof PipeError ||
		failure.error.code !== error.code ||
		failure.error.message !== error.message ||
		failure.error.boundary !== error.boundary
	)
		throw new TypeError('Invalid invocation history')
}
