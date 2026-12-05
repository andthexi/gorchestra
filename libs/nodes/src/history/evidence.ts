import type { PipeError } from 'valleyed'

import { nodeDefinition } from '../node'
import type { InvocationEvidence } from './record-types'
import type { validateInvocations } from './records'

export type Definition = ReturnType<typeof nodeDefinition>

export type Evidence = InvocationEvidence

type Scope = {
	initial?: { input: unknown; output: unknown }
	steps: Map<string, { input: unknown; output: unknown }>
	nested: Map<string, Scope>
}

export type Execution = { run: string[]; root: Scope; invocations: Map<string, Evidence> }

export function scopeDefinition(root: Definition, scope: readonly string[]): Definition {
	let definition = root
	for (const id of scope) {
		const step = definition.steps.find((step) => step.id === id)
		if (step === undefined) throw new TypeError('Invalid invocation history')
		definition = nodeDefinition(step.node)
		if (definition.finalizer === undefined) throw new TypeError('Invalid invocation history')
	}
	return definition
}

export function scopeData(execution: Execution, path: readonly string[]): Scope {
	let scope = execution.root
	for (const id of path) {
		const next = scope.nested.get(id)
		if (next === undefined) throw new TypeError('Invalid invocation history')
		scope = next
	}
	return scope
}

export function original(execution: Execution, evidence: Evidence): Evidence {
	for (;;) {
		switch (evidence.turn.type) {
			case 'start':
				return evidence
			case 'resume': {
				const from = execution.invocations.get(evidence.turn.from)
				if (from === undefined) throw new TypeError('Invalid invocation history')
				evidence = from
				break
			}
			default:
				throw new TypeError('Invalid invocation history')
		}
	}
}

export function publish(execution: Execution, evidence: Evidence): void {
	if (evidence.processed?.status !== 'success') return
	const prepared = original(execution, evidence).prepared
	const scope = scopeData(execution, evidence.scope)
	switch (evidence.stage.type) {
		case 'initial':
		case 'nested':
			if (prepared?.status !== 'success') throw new TypeError('Invalid invocation history')
			scope.initial = { input: prepared.value, output: evidence.processed.value }
			break
		case 'step':
			if (prepared?.status !== 'success') throw new TypeError('Invalid invocation history')
			scope.steps.set(evidence.stage.stepId, { input: prepared.value, output: evidence.processed.value })
			break
		case 'final':
			if (evidence.scope.length > 0) {
				const stepId = evidence.scope.at(-1)
				if (stepId === undefined || scope.initial === undefined)
					throw new TypeError('Invalid invocation history')
				scopeData(execution, evidence.scope.slice(0, -1)).steps.set(stepId, {
					input: scope.initial.input,
					output: evidence.processed.value,
				})
			}
			break
		default:
			throw new TypeError('Invalid invocation history')
	}
}

export function usedChildIds(execution: Execution): Set<string> {
	const ids = new Set<string>()
	for (const evidence of execution.invocations.values()) {
		if (evidence.processed?.status !== 'callChildren') continue
		for (const request of evidence.processed.children) {
			if (ids.has(request.id)) throw new TypeError('Invalid invocation history')
			ids.add(request.id)
		}
	}
	return ids
}

export function completedEvidence(
	record: Exclude<ReturnType<typeof validateInvocations>, PipeError>[number],
): Evidence {
	return {
		scope: record.scope,
		stage: record.stage,
		turn: record.turn,
		...(!('prepared' in record) || record.prepared === undefined ? {} : { prepared: record.prepared.outcome }),
		...(record.returned === undefined ? {} : { returned: record.returned.outcome }),
		...(record.processed === undefined ? {} : { processed: record.processed.outcome }),
	} as Evidence
}
