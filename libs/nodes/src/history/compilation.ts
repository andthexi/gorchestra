import type { PipeError } from 'valleyed'

import { nodeDefinition } from '../node'
import type { Registry } from '../registry'
import {
	original,
	publish,
	scopeDefinition,
	usedChildIds,
	type Definition,
	type Evidence,
	type Execution,
} from './evidence'
import { jsonIdentity } from './history-input'
import { childrenReady, successor } from './progression'
import type { validateInvocations } from './records'

function validatePredecessor(root: Definition, execution: Execution, evidence: Evidence) {
	if (evidence.stage.type === 'initial') throw new TypeError('Invalid invocation history')
	const previous = execution.invocations.get(evidence.stage.previous)
	if (previous?.processed?.status !== 'success') throw new TypeError('Invalid invocation history')
	const expected = successor(root, previous, evidence.stage.previous)
	if (
		expected === undefined ||
		JSON.stringify(expected.scope) !== JSON.stringify(evidence.scope) ||
		expected.stage.type !== evidence.stage.type ||
		(expected.stage.type === 'step' &&
			(evidence.stage.type !== 'step' || expected.stage.stepId !== evidence.stage.stepId))
	)
		throw new TypeError('Invalid invocation history')
}

function validateResume(
	execution: Execution,
	evidence: Evidence,
	resumes: ReadonlySet<string>,
	position: ReadonlySet<string> | undefined,
) {
	if (evidence.turn.type !== 'resume') throw new TypeError('Invalid invocation history')
	const from = execution.invocations.get(evidence.turn.from)
	if (
		from === undefined ||
		(from.processed?.status !== 'wait' && from.processed?.status !== 'callChildren') ||
		resumes.has(evidence.turn.from) ||
		JSON.stringify(from.scope) !== JSON.stringify(evidence.scope) ||
		from.stage.type !== evidence.stage.type ||
		(from.stage.type !== 'initial' &&
			(evidence.stage.type === 'initial' || from.stage.previous !== evidence.stage.previous)) ||
		(from.stage.type === 'step' &&
			(evidence.stage.type !== 'step' || from.stage.stepId !== evidence.stage.stepId)) ||
		original(execution, from).prepared?.status !== 'success' ||
		!position?.has(evidence.turn.from)
	)
		throw new TypeError('Invalid invocation history')
}

function validateInputEvidence(selected: Definition, evidence: Evidence) {
	if (evidence.stage.type === 'initial' && evidence.turn.type === 'start') {
		const supplied = Object.hasOwn(evidence.stage, 'input')
		if (supplied !== (selected.input !== undefined)) throw new TypeError('Invalid invocation history')
		if (supplied && evidence.stage.input === undefined) throw new TypeError('Invalid invocation history')
	}
	if (
		selected.input === undefined &&
		evidence.prepared?.status === 'success' &&
		evidence.prepared.value !== undefined
	)
		throw new TypeError('Invalid invocation history')
	if (
		evidence.stage.type === 'final' &&
		evidence.prepared !== undefined &&
		(evidence.prepared.status !== 'success' || evidence.prepared.value !== undefined)
	)
		throw new TypeError('Invalid invocation history')
}

function validateCapabilities(definition: Definition, evidence: Evidence) {
	let selected = definition
	switch (evidence.stage.type) {
		case 'step': {
			const stepId = evidence.stage.stepId
			const step = definition.steps.find((step) => step.id === stepId)
			if (step === undefined) throw new TypeError('Invalid invocation history')
			selected = nodeDefinition(step.node)
			break
		}
		case 'initial':
		case 'nested':
		case 'final':
			break
		default:
			throw new TypeError('Invalid invocation history')
	}
	if (evidence.processed?.status === 'error' && (evidence.stage.type === 'final' || selected.error === undefined))
		throw new TypeError('Invalid invocation history')
	validateInputEvidence(selected, evidence)
	if (evidence.stage.type !== 'final' && selected.continuation !== undefined) return
	if (evidence.turn.type === 'resume') throw new TypeError('Invalid invocation history')
	if (evidence.processed?.status === 'wait') throw new TypeError('Invalid invocation history')
	if (evidence.processed?.status === 'callChildren') throw new TypeError('Invalid invocation history')
}

export function validateExecutions(executions: Map<string, Execution>, nodes: Map<string, Definition>) {
	for (const [key, execution] of executions) {
		const root = nodes.get(key)
		if (root === undefined) throw new TypeError('Invalid invocation history')
		const visited = new Set<string>()
		const visiting = new Set<string>()
		const positions = new Map<string, Set<string>>()
		const resumes = new Set<string>()
		const visit = (id: string): void => {
			if (visited.has(id)) return
			const evidence = execution.invocations.get(id)
			if (evidence === undefined || visiting.has(id)) throw new TypeError('Invalid invocation history')
			visiting.add(id)
			const definition = scopeDefinition(root, evidence.scope)
			switch (evidence.stage.type) {
				case 'initial':
					break
				case 'nested':
				case 'step':
				case 'final': {
					visit(evidence.stage.previous)
					validatePredecessor(root, execution, evidence)
					break
				}
				default:
					throw new TypeError('Invalid invocation history')
			}
			const position = JSON.stringify([
				evidence.scope,
				evidence.stage.type,
				'stepId' in evidence.stage ? evidence.stage.stepId : undefined,
			])
			switch (evidence.turn.type) {
				case 'start': {
					if (positions.has(position)) throw new TypeError('Invalid invocation history')
					positions.set(position, new Set([id]))
					break
				}
				case 'resume': {
					visit(evidence.turn.from)
					validateResume(execution, evidence, resumes, positions.get(position))
					resumes.add(evidence.turn.from)
					positions.get(position)?.add(id)
					break
				}
				default:
					throw new TypeError('Invalid invocation history')
			}
			let data = execution.root
			for (const segment of evidence.scope) {
				let nested = data.nested.get(segment)
				if (nested === undefined) {
					nested = { steps: new Map(), nested: new Map() }
					data.nested.set(segment, nested)
				}
				data = nested
			}
			validateCapabilities(definition, evidence)
			publish(execution, evidence)
			visiting.delete(id)
			visited.add(id)
		}
		for (const id of execution.invocations.keys()) visit(id)
	}
	validateFamily(executions, nodes)
}

function validateParentAdmission(executions: ReadonlyMap<string, Execution>, execution: Execution) {
	if (execution.run.length > 1) {
		const parent = executions.get(JSON.stringify(execution.run.slice(0, -1)))
		if (parent === undefined) throw new TypeError('Invalid invocation history')
		const requests = [...parent.invocations.values()].flatMap((evidence) =>
			evidence.processed?.status === 'callChildren'
				? evidence.processed.children.filter(
						(child) => JSON.stringify(child.run) === JSON.stringify(execution.run),
					)
				: [],
		)
		const initial = [...execution.invocations.values()].find(
			(evidence) => evidence.stage.type === 'initial' && evidence.turn.type === 'start',
		)
		if (
			requests.length !== 1 ||
			initial?.stage.type !== 'initial' ||
			!('node' in initial.stage) ||
			jsonIdentity(initial.stage.node) !== jsonIdentity(requests[0]!.node) ||
			jsonIdentity(initial.stage.input) !== jsonIdentity(requests[0]!.input)
		)
			throw new TypeError('Invalid invocation history')
	}
}

function validateFamily(executions: Map<string, Execution>, nodes: Map<string, Definition>) {
	for (const execution of executions.values()) {
		usedChildIds(execution)
		validateParentAdmission(executions, execution)
		for (const evidence of execution.invocations.values()) {
			if (evidence.turn.type === 'resume' && !childrenReady(executions, nodes, execution, evidence.turn.from))
				throw new TypeError('Invalid invocation history')
		}
	}
}

export async function resolveExecutions(
	records: Exclude<ReturnType<typeof validateInvocations>, PipeError>,
	registry: Registry,
) {
	const nodes = new Map<string, Definition>()
	const executions = new Map<string, Execution>()
	for (const record of records) {
		if (record.stage.type !== 'initial') continue
		if (record.turn.type !== 'start') continue
		if (!('node' in record.stage)) continue
		const result = await registry.resolve(record.stage.node)
		switch (result.status) {
			case 'failure':
				throw new Error('Node definition resolution failed', { cause: result.error })
			case 'success': {
				const key = JSON.stringify(record.run)
				nodes.set(key, nodeDefinition(result.node))
				executions.set(key, {
					run: record.run,
					root: { steps: new Map(), nested: new Map() },
					invocations: new Map(),
				})
				break
			}
			default:
				throw new TypeError('Invalid invocation history')
		}
	}
	return { nodes, executions }
}
