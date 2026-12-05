import { nodeDefinition } from '../node'
import { scopeDefinition, type Definition, type Evidence, type Execution } from './evidence'
import type { InvocationInstruction, ProcessedOutcome } from './record-types'

export function executionTerminal(
	root: Definition,
	execution: Execution,
): { id: string; outcome: Extract<ProcessedOutcome, { status: 'success' | 'error' | 'failure' }> } | undefined {
	for (const [id, evidence] of execution.invocations) {
		const outcome = evidence.processed
		if (outcome === undefined) continue
		switch (outcome.status) {
			case 'error':
			case 'failure':
				return { id, outcome }
			case 'success':
				if (successor(root, evidence, id) === undefined) return { id, outcome }
				break
			case 'wait':
			case 'callChildren':
				break
			default:
				throw new TypeError('Invalid invocation history')
		}
	}
	return undefined
}

function batchReady(
	executions: ReadonlyMap<string, Execution>,
	nodes: ReadonlyMap<string, Definition>,
	evidence: Evidence,
): boolean {
	if (evidence.processed?.status === 'callChildren') {
		for (const request of evidence.processed.children) {
			const key = JSON.stringify(request.run)
			const child = executions.get(key)
			const definition = nodes.get(key)
			if (child === undefined || definition === undefined || executionTerminal(definition, child) === undefined)
				return false
		}
	}
	return true
}

export function childrenReady(
	executions: ReadonlyMap<string, Execution>,
	nodes: ReadonlyMap<string, Definition>,
	parent: Execution,
	from: string,
): boolean {
	let id: string | undefined = from
	while (id !== undefined) {
		const evidence = parent.invocations.get(id)
		if (evidence === undefined) throw new TypeError('Invalid invocation history')
		if (!batchReady(executions, nodes, evidence)) return false
		switch (evidence.turn.type) {
			case 'resume':
				id = evidence.turn.from
				break
			case 'start':
				id = evidence.stage.type === 'initial' ? undefined : evidence.stage.previous
				break
			default:
				throw new TypeError('Invalid invocation history')
		}
	}
	return true
}

export function resumeInstruction(run: readonly string[], evidence: Evidence, id: string): InvocationInstruction {
	if (evidence.stage.type === 'final') throw new TypeError('Invalid invocation history')
	return {
		execution: { type: 'advance' },
		run,
		scope: evidence.scope,
		stage: evidence.stage.type === 'initial' ? { type: 'initial' } : evidence.stage,
		turn: { type: 'resume', from: id },
	}
}

export function successor(
	root: Definition,
	evidence: Evidence,
	id: string,
):
	| Pick<
			Extract<InvocationInstruction, { execution: { type: 'advance' }; turn: { type: 'start' } }>,
			'scope' | 'stage'
	  >
	| undefined {
	let scope = evidence.scope
	let definition = scopeDefinition(root, scope)
	let position: number
	switch (evidence.stage.type) {
		case 'initial':
		case 'nested':
			position = -1
			break
		case 'step': {
			const stepId = evidence.stage.stepId
			position = definition.steps.findIndex((step) => step.id === stepId)
			if (position < 0) throw new TypeError('Invalid invocation history')
			break
		}
		case 'final': {
			if (definition.finalizer === undefined) throw new TypeError('Invalid invocation history')
			if (scope.length === 0) return undefined
			const stepId = scope.at(-1)
			scope = scope.slice(0, -1)
			definition = scopeDefinition(root, scope)
			position = definition.steps.findIndex((step) => step.id === stepId)
			if (position < 0) throw new TypeError('Invalid invocation history')
			break
		}
		default:
			throw new TypeError('Invalid invocation history')
	}
	const step = definition.steps[position + 1]
	if (step !== undefined) {
		return nodeDefinition(step.node).finalizer === undefined
			? { scope, stage: { type: 'step', stepId: step.id, previous: id } }
			: { scope: [...scope, step.id], stage: { type: 'nested', previous: id } }
	}
	return definition.finalizer === undefined ? undefined : { scope, stage: { type: 'final', previous: id } }
}

export function resumeAdmitted(execution: Execution, id: string): boolean {
	return [...execution.invocations.values()].some((entry) => entry.turn.type === 'resume' && entry.turn.from === id)
}

export function parentResume(
	executions: ReadonlyMap<string, Execution>,
	nodes: ReadonlyMap<string, Definition>,
	run: readonly string[],
): InvocationInstruction[] {
	const parent = executions.get(JSON.stringify(run.slice(0, -1)))
	if (parent === undefined) throw new TypeError('Invalid invocation history')
	for (const [id, requester] of parent.invocations) {
		if (
			requester.processed?.status !== 'callChildren' ||
			!requester.processed.children.some((child) => JSON.stringify(child.run) === JSON.stringify(run))
		)
			continue
		if (resumeAdmitted(parent, id) || !childrenReady(executions, nodes, parent, id)) return []
		return structuredClone([resumeInstruction(parent.run, requester, id)])
	}
	throw new TypeError('Invalid invocation history')
}
