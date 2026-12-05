import { PipeError, v } from 'valleyed'

import type { PreparedNodeAST } from './ast'
import { Binding, evaluateBinding } from './binding'
import { captureHistory, jsonIdentity } from './history-input'
import {
	rawOutcome,
	validateChildren,
	validateFailure,
	validateInvocations,
	validateWait,
	type InvocationInstruction,
	type InvocationEvidence,
	type PreparationOutcome,
	type ProcessedOutcome,
	type RawOutcome,
} from './invocation'
import type { JSONValue } from './json'
import { Node, nodeDefinition } from './node'
import { payloadFits } from './payload'
import { Registry } from './registry'
import type { ChildResult, Failure, RunContext } from './types'

export type HistoryContext = {
	registry: Registry
	getChildResult(id: string): Promise<ChildResult>
}
type Definition = ReturnType<typeof nodeDefinition>
type Evidence = InvocationEvidence
type Scope = {
	initial?: { input: unknown; output: unknown }
	steps: Map<string, { input: unknown; output: unknown }>
	nested: Map<string, Scope>
}
type Execution = { run: string[]; root: Scope; invocations: Map<string, Evidence> }
const validateRaw = v.compile(rawOutcome)

function executionFailure(message: string): Failure {
	return { status: 'failure', error: { code: 'execution', message } }
}
function validationFailure(boundary: 'input' | 'output' | 'error' | 'continuation'): Failure {
	return { status: 'failure', error: { code: 'validation', boundary, message: 'Node validation failed' } }
}
function executionTerminal(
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

function childrenReady(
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
function resumeInstruction(run: readonly string[], evidence: Evidence, id: string): InvocationInstruction {
	if (evidence.stage.type === 'final') throw new TypeError('Invalid invocation history')
	return {
		execution: { type: 'advance' },
		run,
		scope: evidence.scope,
		stage: evidence.stage.type === 'initial' ? { type: 'initial' } : evidence.stage,
		turn: { type: 'resume', from: id },
	}
}
function scopeDefinition(root: Definition, scope: readonly string[]): Definition {
	let definition = root
	for (const id of scope) {
		const step = definition.steps.find((step) => step.id === id)
		if (step === undefined) throw new TypeError('Invalid invocation history')
		definition = nodeDefinition(step.node)
		if (definition.finalizer === undefined) throw new TypeError('Invalid invocation history')
	}
	return definition
}
function scopeData(execution: Execution, path: readonly string[]): Scope {
	let scope = execution.root
	for (const id of path) {
		const next = scope.nested.get(id)
		if (next === undefined) throw new TypeError('Invalid invocation history')
		scope = next
	}
	return scope
}
function successor(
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
function original(execution: Execution, evidence: Evidence): Evidence {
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
function publish(execution: Execution, evidence: Evidence): void {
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
	if (
		evidence.stage.type === 'final' &&
		evidence.prepared !== undefined &&
		(evidence.prepared.status !== 'success' || evidence.prepared.value !== undefined)
	)
		throw new TypeError('Invalid invocation history')
	if (
		(evidence.turn.type === 'resume' ||
			evidence.processed?.status === 'wait' ||
			evidence.processed?.status === 'callChildren') &&
		(evidence.stage.type === 'final' || selected.continuation === undefined)
	)
		throw new TypeError('Invalid invocation history')
}

function validateExecutions(executions: Map<string, Execution>, nodes: Map<string, Definition>) {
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

function usedChildIds(execution: Execution): Set<string> {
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

function processSuccess(
	definition: Definition,
	evidence: Evidence,
	raw: RawOutcome,
	execution: Execution,
): ProcessedOutcome {
	let processed: ProcessedOutcome
	if (evidence.stage.type === 'final' && definition.finalizer?.type === 'initial') {
		processed = {
			status: 'success',
			value: structuredClone(scopeData(execution, evidence.scope).initial?.output),
		}
	} else {
		const value = raw.value
		const output = evidence.stage.type === 'final' ? definition.publicOutput : definition.output
		processed = output.validate(value) ? { status: 'success', value } : validationFailure('output')
	}
	return processed
}
function processError(definition: Definition, evidence: Evidence, raw: RawOutcome): ProcessedOutcome {
	const error = raw.error
	return evidence.stage.type === 'final' || definition.error === undefined
		? executionFailure('Node returned an unsupported outcome')
		: definition.error.validate(error)
			? { status: 'error', error }
			: validationFailure('error')
}

function processWait(definition: Definition, evidence: Evidence, raw: RawOutcome): ProcessedOutcome {
	let processed: ProcessedOutcome
	const wait = validateWait(raw)
	if (wait instanceof PipeError || evidence.stage.type === 'final' || definition.continuation === undefined) {
		processed = executionFailure('Node returned an unsupported outcome')
	} else {
		const continuation = wait.continuation
		processed = definition.continuation.validate(continuation)
			? { status: 'wait', duration: wait.duration, continuation }
			: validationFailure('continuation')
	}
	return processed
}
function processChildren(
	definition: Definition,
	evidence: Evidence,
	raw: RawOutcome,
	execution: Execution,
): ProcessedOutcome {
	let processed: ProcessedOutcome
	const call = validateChildren(raw)
	const used = usedChildIds(execution)
	if (
		call instanceof PipeError ||
		evidence.stage.type === 'final' ||
		definition.continuation === undefined ||
		call.children.some((child) => used.has(child.id))
	) {
		processed = executionFailure('Node returned an unsupported outcome')
	} else {
		const continuation = call.continuation
		processed = definition.continuation.validate(continuation)
			? ({
					status: 'callChildren',
					children: call.children.map((child) => ({
						...child,
						run: [...execution.run, child.id],
					})),
					continuation,
				} as ProcessedOutcome)
			: validationFailure('continuation')
	}
	return processed
}

function finalReturn(definition: Definition, execution: Execution, evidence: Evidence): RawOutcome {
	let returned: RawOutcome
	const finalizer = definition.finalizer
	if (finalizer === undefined) throw new TypeError('Invalid invocation history')
	switch (finalizer.type) {
		case 'initial':
			returned = {
				status: 'success',
				value: structuredClone(scopeData(execution, evidence.scope).initial?.output),
			}
			break
		case 'binding':
			returned = { status: 'success', value: evaluateBinding(finalizer.binding) }
			break
		default:
			throw new TypeError('Invalid invocation history')
	}
	return returned
}

function resumeAdmitted(execution: Execution, id: string): boolean {
	return [...execution.invocations.values()].some((entry) => entry.turn.type === 'resume' && entry.turn.from === id)
}

function parentResume(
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

function completedEvidence(record: Exclude<ReturnType<typeof validateInvocations>, PipeError>[number]): Evidence {
	return {
		scope: record.scope,
		stage: record.stage,
		turn: record.turn,
		...(!('prepared' in record) || record.prepared === undefined ? {} : { prepared: record.prepared.outcome }),
		...(record.returned === undefined ? {} : { returned: record.returned.outcome }),
		...(record.processed === undefined ? {} : { processed: record.processed.outcome }),
	} as Evidence
}

async function resolveExecutions(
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

export class InvocationHistory {
	readonly #context: HistoryContext
	readonly #runContext: RunContext
	readonly #executions: Map<string, Execution>
	readonly #nodes: Map<string, Definition>
	readonly #work: { run: string[]; id: string }
	#pendingRun: Promise<RawOutcome> | undefined

	private constructor(
		context: HistoryContext,
		executions: Map<string, Execution>,
		nodes: Map<string, Definition>,
		work: { run: string[]; id: string },
	) {
		this.#context = context
		this.#executions = executions
		this.#nodes = nodes
		this.#work = work
		this.#runContext = Object.freeze({
			getChildResult: async (id: string) => structuredClone(await context.getChildResult(id)),
			limits: Object.freeze({ maxChildrenPerCall: 10, maxPayloadBytes: 1_048_576 }),
		})
	}

	static async compile(
		context: HistoryContext,
		invocations: unknown,
		currentInvocationId: string,
	): Promise<InvocationHistory> {
		const { records, capturedContext } = captureHistory(context, invocations, currentInvocationId)
		const { nodes, executions } = await resolveExecutions(records, capturedContext.registry)
		let work: { run: string[]; id: string } | undefined
		for (const record of records) {
			const execution = executions.get(JSON.stringify(record.run))
			if (execution === undefined) throw new TypeError('Invalid invocation history')
			execution.invocations.set(record.id, completedEvidence(record))
			if (record.id === currentInvocationId) work = { run: record.run, id: record.id }
		}
		try {
			validateExecutions(executions, nodes)
		} catch {
			throw new TypeError('Invalid invocation history')
		}
		if (work === undefined) throw new TypeError('Invalid invocation history')
		return new InvocationHistory(capturedContext, executions, nodes, work)
	}

	#execution(): Execution {
		const execution = this.#executions.get(JSON.stringify(this.#work.run))
		if (execution === undefined) throw new TypeError('No invocation work available')
		return execution
	}
	#evidence(): Evidence {
		const evidence = this.#execution().invocations.get(this.#work.id)
		if (evidence === undefined) throw new TypeError('No invocation work available')
		return evidence
	}
	#rootDefinition(): Definition {
		const definition = this.#nodes.get(JSON.stringify(this.#work.run))
		if (definition === undefined) throw new TypeError('No invocation work available')
		return definition
	}
	#save(evidence: Evidence): void {
		this.#execution().invocations.set(this.#work.id, evidence)
	}
	#definition(): Definition {
		const evidence = this.#evidence()
		const definition = scopeDefinition(this.#rootDefinition(), evidence.scope)
		if (evidence.stage.type !== 'step') return definition
		const stepId = evidence.stage.stepId
		const step = definition.steps.find((step) => step.id === stepId)
		if (step === undefined) throw new TypeError('No invocation work available')
		return nodeDefinition(step.node)
	}

	canWork(): boolean {
		return this.#evidence().processed === undefined
	}

	prepare(): PreparationOutcome | null {
		const evidence = this.#evidence()
		if (evidence.turn.type === 'resume' || evidence.prepared !== undefined || evidence.processed !== undefined)
			return null
		let outcome: PreparationOutcome
		try {
			let value: unknown
			switch (evidence.stage.type) {
				case 'initial':
					value = structuredClone(evidence.stage.input)
					break
				case 'step':
				case 'nested': {
					let path: string[]
					let stepId: string | undefined
					switch (evidence.stage.type) {
						case 'nested':
							path = evidence.scope.slice(0, -1)
							stepId = evidence.scope.at(-1)
							break
						case 'step':
							path = evidence.scope
							stepId = evidence.stage.stepId
							break
						default:
							throw new TypeError('Invalid invocation history')
					}
					const step = scopeDefinition(this.#rootDefinition(), path).steps.find((step) => step.id === stepId)
					if (step === undefined) throw new TypeError('Invalid invocation history')
					value = step.input === undefined ? undefined : evaluateBinding(step.input)
					break
				}
				case 'final':
					outcome = { status: 'success', value: undefined }
					this.#save({ ...evidence, prepared: outcome } as Evidence)
					return structuredClone(outcome)
				default:
					throw new TypeError('Invalid invocation history')
			}
			if (!payloadFits(value)) throw new RangeError()
			outcome = this.#definition().input.validate(value)
				? { status: 'success', value }
				: {
						status: 'failure',
						error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
					}
			if (outcome.status === 'success' && !payloadFits(outcome.value))
				outcome = { status: 'failure', error: { code: 'execution', message: 'Node preparation failed' } }
		} catch {
			outcome = { status: 'failure', error: { code: 'execution', message: 'Node preparation failed' } }
		}
		this.#save({ ...evidence, prepared: outcome } as Evidence)
		return structuredClone(outcome)
	}

	async run(): Promise<RawOutcome | null> {
		const evidence = this.#evidence()
		if (
			evidence.returned !== undefined ||
			evidence.processed !== undefined ||
			evidence.prepared?.status === 'failure'
		)
			return null
		const prepared = original(this.#execution(), evidence).prepared
		if (prepared?.status !== 'success') throw new TypeError('Invocation has not been prepared')
		if (this.#pendingRun === undefined) {
			const input = prepared.value
			this.#pendingRun = Promise.resolve().then(async () => {
				let outcome: RawOutcome
				try {
					const definition = this.#definition()
					let returned: unknown
					if (evidence.stage.type === 'final') {
						returned = finalReturn(definition, this.#execution(), evidence)
					} else {
						let invocation
						switch (evidence.turn.type) {
							case 'start':
								invocation = { type: 'start', input: structuredClone(input) }
								break
							case 'resume': {
								const from = this.#execution().invocations.get(evidence.turn.from)
								if (from?.processed?.status !== 'wait' && from?.processed?.status !== 'callChildren')
									throw new TypeError('Invalid invocation history')
								invocation = {
									type: 'resume',
									input: structuredClone(input),
									continuation: structuredClone(from.processed.continuation),
								}
								break
							}
							default:
								throw new TypeError('Invalid invocation history')
						}
						returned =
							payloadFits(input) && payloadFits(invocation)
								? await Reflect.apply(definition.run, undefined, [this.#runContext, invocation])
								: executionFailure('Node payload exceeds limit')
					}
					const parsed = payloadFits(returned)
						? validateRaw(returned)
						: executionFailure('Node payload exceeds limit')
					outcome =
						parsed instanceof PipeError
							? executionFailure('Node returned an unsupported outcome')
							: structuredClone(parsed)
				} catch {
					outcome = executionFailure('Node run failed')
				}
				this.#save({ ...evidence, returned: outcome } as Evidence)
				return outcome
			})
		}
		return structuredClone(await this.#pendingRun)
	}

	process(): ProcessedOutcome | null {
		const evidence = this.#evidence()
		if (evidence.processed !== undefined) return null
		if (!this.canWork()) throw new TypeError('No invocation work available')
		if (evidence.prepared?.status === 'failure') {
			evidence.processed = structuredClone(evidence.prepared)
			return structuredClone(evidence.processed)
		}
		if (evidence.returned === undefined) throw new TypeError('Invocation has not returned')
		const definition = this.#definition()
		let processed: ProcessedOutcome
		try {
			const raw = payloadFits(evidence.returned)
				? structuredClone(evidence.returned)
				: executionFailure('Node payload exceeds limit')
			switch (raw.status) {
				case 'success':
					processed = processSuccess(definition, evidence, raw, this.#execution())
					break
				case 'error':
					processed = processError(definition, evidence, raw)
					break
				case 'failure': {
					const failure = validateFailure(raw)
					processed =
						failure instanceof PipeError
							? executionFailure('Node returned an invalid failure payload')
							: failure
					break
				}
				case 'wait':
					processed = processWait(definition, evidence, raw)
					break
				case 'callChildren':
					processed = processChildren(definition, evidence, raw, this.#execution())
					break
				default:
					throw new TypeError('Unsupported outcome')
			}
			const envelope =
				processed.status === 'callChildren'
					? {
							...processed,
							children: processed.children.map((child) => ({
								id: child.id,
								node: child.node,
								...(child.input === undefined ? {} : { input: child.input }),
							})),
						}
					: processed
			if (!payloadFits(processed.status === 'success' ? processed.value : envelope))
				processed = executionFailure('Node payload exceeds limit')
		} catch {
			processed = executionFailure('Node processing failed')
		}
		evidence.processed = processed
		publish(this.#execution(), evidence)
		return structuredClone(processed)
	}

	next(): InvocationInstruction[] {
		const evidence = this.#evidence()
		if (evidence.processed === undefined) return []
		switch (evidence.processed.status) {
			case 'callChildren':
				return structuredClone(
					evidence.processed.children
						.filter((child) => !this.#executions.has(JSON.stringify(child.run)))
						.map((child) => ({
							execution: { type: 'admit' as const, node: child.node },
							run: child.run,
							scope: [] as const,
							stage: {
								type: 'initial' as const,
								...(child.input === undefined ? {} : { input: child.input }),
							},
							turn: { type: 'start' as const },
						})),
				)
			case 'wait':
				if (resumeAdmitted(this.#execution(), this.#work.id)) return []
				return childrenReady(this.#executions, this.#nodes, this.#execution(), this.#work.id)
					? structuredClone([resumeInstruction(this.#work.run, evidence, this.#work.id)])
					: []
			case 'success':
			case 'error':
			case 'failure':
				break
			default:
				throw new TypeError('Invalid invocation history')
		}
		const terminal = executionTerminal(this.#rootDefinition(), this.#execution())
		if (terminal?.id === this.#work.id && this.#work.run.length > 1) {
			return parentResume(this.#executions, this.#nodes, this.#work.run)
		}
		if (evidence.processed.status !== 'success') return []
		const next = successor(this.#rootDefinition(), evidence, this.#work.id)
		if (next === undefined) return []
		for (const admitted of this.#execution().invocations.values()) {
			if (admitted.stage.type !== 'initial' && admitted.stage.previous === this.#work.id) return []
		}
		return structuredClone([
			{ execution: { type: 'advance' }, run: this.#work.run, ...next, turn: { type: 'start' } },
		])
	}

	static {
		if (import.meta.vitest) {
			const { it, expect, vi } = import.meta.vitest
			it('publishes resumed input/output references without duplicate preparation or replay and plans without effects', async () => {
				const { Binding } = await import('./binding')
				const waiting = Node.from({
					input: v.object({ title: v.string() }),
					output: v.object({ done: v.boolean() }),
					continuation: v.null(),
					run: (_context, invocation) => {
						switch (invocation.type) {
							case 'start':
								return { status: 'wait', duration: 1, continuation: null }
							case 'resume':
								return { status: 'success', value: { done: true } }
							default:
								throw new TypeError('Invalid invocation')
						}
					},
				})
				const pipeline = waiting.step('leaf', waiting, Binding.literal({ title: 'leaf' }))
				const context = {
					registry: new Registry({
						backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Work: pipeline } }) }],
					}),
					getChildResult: () => Promise.resolve({ status: 'none' as const }),
				}
				const inputSpy = vi.spyOn(nodeDefinition(waiting).input, 'validate')
				const continuationSpy = vi.spyOn(nodeDefinition(waiting).continuation!, 'validate')
				const outputSpy = vi.spyOn(nodeDefinition(waiting).output, 'validate')
				const bindingSpy = vi.spyOn(await import('./binding'), 'evaluateBinding')
				const registrySpy = vi.spyOn(context.registry, 'resolve')
				const records: Record<string, unknown>[] = [
					{
						id: 'I1',
						run: ['E1'],
						scope: [],
						stage: {
							type: 'initial',
							node: { type: 'reference', module: 'waiting', export: 'Work', version: 'v1' },
							input: { title: 'root' },
						},
						turn: { type: 'start' },
					},
				]
				let id = 'I1'
				for (;;) {
					const record = records.find((record) => record['id'] === id)!
					const history = await InvocationHistory.compile(context, JSON.stringify(records), id)
					const prepared = history.prepare()
					if (prepared !== null) record['prepared'] = { at: 'host', outcome: prepared }
					const returned = await history.run()
					record['returned'] = { at: 'host', outcome: returned }
					const processed = history.process()
					record['processed'] = { at: 'host', outcome: processed }
					const execution = history.#execution()
					const evidence = history.#evidence()
					const scope = scopeData(execution, evidence.scope)
					if (evidence.turn.type === 'resume') {
						expect(Object.keys(evidence).sort()).toEqual([
							'processed',
							'returned',
							'scope',
							'stage',
							'turn',
						])
						expect(evidence).not.toHaveProperty('prepared')
						const start = original(execution, evidence)
						if (start.prepared?.status !== 'success' || evidence.processed?.status !== 'success')
							throw new Error('Expected success')
						const summary = evidence.stage.type === 'initial' ? scope.initial : scope.steps.get('leaf')
						expect(summary?.input).toBe(start.prepared.value)
						expect(summary?.output).toBe(evidence.processed.value)
					}
					const before = structuredClone(history.#executions)
					const counts = [
						inputSpy.mock.calls.length,
						continuationSpy.mock.calls.length,
						outputSpy.mock.calls.length,
						bindingSpy.mock.calls.length,
						registrySpy.mock.calls.length,
					]
					const next = history.next()
					expect(history.next()).toEqual(next)
					expect(history.#executions).toEqual(before)
					expect([
						inputSpy.mock.calls.length,
						continuationSpy.mock.calls.length,
						outputSpy.mock.calls.length,
						bindingSpy.mock.calls.length,
						registrySpy.mock.calls.length,
					]).toEqual(counts)
					if (next.length === 0) break
					const instruction = structuredClone(next[0]!)
					Reflect.set(next[0]!.turn, 'from', 'mutated')
					expect(history.next()[0]).toEqual(instruction)
					id = `I${records.length + 1}`
					records.push({
						id,
						run: instruction.run,
						scope: instruction.scope,
						stage: instruction.stage,
						turn: instruction.turn,
					})
				}
				expect(inputSpy).toHaveBeenCalledTimes(2)
				expect(continuationSpy).toHaveBeenCalledTimes(2)
				expect(outputSpy).toHaveBeenCalledTimes(2)
				expect(bindingSpy).toHaveBeenCalledTimes(1)
				vi.restoreAllMocks()
			})
			function assertCanonicalSummary(canonical: Execution, evidence: Evidence) {
				const local = scopeData(canonical, evidence.scope)
				switch (evidence.stage.type) {
					case 'initial':
					case 'nested':
						expect(local.initial?.input).toBe(
							evidence.prepared?.status === 'success' ? evidence.prepared.value : undefined,
						)
						expect(local.initial?.output).toBe(
							evidence.processed?.status === 'success' ? evidence.processed.value : undefined,
						)
						break
					case 'step':
						expect(local.steps.get('leaf')?.output).toBe(
							evidence.processed?.status === 'success' ? evidence.processed.value : undefined,
						)
						break
					case 'final':
						if (evidence.scope.length > 0) {
							expect(canonical.root.steps.get('nested')?.input).toBe(local.initial?.input)
							expect(canonical.root.steps.get('nested')?.output).toBe(
								evidence.processed?.status === 'success' ? evidence.processed.value : undefined,
							)
							expect([...canonical.root.steps.keys()]).toEqual(['nested'])
							expect([...local.steps.keys()]).toEqual(['leaf'])
						}
						break
					default:
						throw new TypeError('Invalid invocation history')
				}
			}

			it('keeps canonical timestamp-free scope summaries linked to established evidence and next strictly read-only', async () => {
				const { Binding } = await import('./binding')
				const observations: unknown[] = []
				const payload = v.define<{ title?: string }, { title?: string }>(() => ({}), {
					schema: () => ({
						type: 'object',
						properties: { title: { type: 'string', default: 'defaulted' } },
						required: ['title'],
					}),
				})
				const original = Node.from({
					input: payload,
					output: payload,
					run: (_context, invocation) => {
						observations.push(structuredClone(invocation.input))
						invocation.input.title = 'author mutation'
						return { status: 'success', value: {} }
					},
				})
				const leaf = Node.from({
					input: payload,
					output: v.boolean(),
					run: (_context, invocation) => {
						observations.push(structuredClone(invocation.input))
						return { status: 'success', value: true }
					},
				})
				const nested = original
					.step('leaf', leaf, Binding.literal({}))
					.returns(v.boolean(), Binding.literal(true))
				const pipeline = original.step('nested', nested, Binding.literal({}))
				const bindingSpy = vi.spyOn(await import('./binding'), 'evaluateBinding')
				const inputSpy = vi.spyOn(nodeDefinition(original).input, 'validate')
				const outputSpy = vi.spyOn(nodeDefinition(original).output, 'validate')
				const leafInputSpy = vi.spyOn(nodeDefinition(leaf).input, 'validate')
				const leafOutputSpy = vi.spyOn(nodeDefinition(leaf).output, 'validate')
				const finalSpy = vi.spyOn(nodeDefinition(nested).publicOutput, 'validate')
				const registry = new Registry({
					backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Pipeline: pipeline } }) }],
				})
				const registrySpy = vi.spyOn(registry, 'resolve')
				const context = { registry, getChildResult: () => Promise.resolve({ status: 'none' as const }) }
				const records: Record<string, unknown>[] = [
					{
						id: 'I1',
						run: ['E1'],
						scope: [],
						stage: {
							type: 'initial',
							node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
							input: {},
						},
						turn: { type: 'start' },
					},
				]
				const checkpoint = (outcome: unknown) => ({ at: 'host checkpoint', outcome })
				let current = 'I1'
				for (;;) {
					const record = records.find((record) => record['id'] === current)!
					const history = await InvocationHistory.compile(context, JSON.stringify(records), current)
					const prepared = history.prepare()
					record['prepared'] = checkpoint(structuredClone(prepared))
					if (prepared?.status === 'success' && typeof prepared.value === 'object' && prepared.value !== null)
						Reflect.set(prepared.value, 'title', 'caller mutation')
					expect(history.prepare()).toBeNull()
					const raw = await history.run()
					record['returned'] = checkpoint(structuredClone(raw))
					if (raw !== null && typeof raw['value'] === 'object' && raw['value'] !== null)
						Reflect.set(raw['value'], 'title', 'caller raw mutation')
					const processed = history.process()
					record['processed'] = checkpoint(structuredClone(processed))
					if (
						processed?.status === 'success' &&
						typeof processed.value === 'object' &&
						processed.value !== null
					)
						Reflect.set(processed.value, 'title', 'caller processed mutation')
					const canonical = history.#executions.get('["E1"]')!
					expect(Object.keys(canonical).sort()).toEqual(['invocations', 'root', 'run'])
					expect(history.#work).toEqual({ run: ['E1'], id: current })
					const evidence = canonical.invocations.get(current)!
					expect(Object.keys(evidence).sort()).toEqual([
						'prepared',
						'processed',
						'returned',
						'scope',
						'stage',
						'turn',
					])
					assertCanonicalSummary(canonical, evidence)
					const before = structuredClone(history.#executions)
					const counts = [
						inputSpy.mock.calls.length,
						outputSpy.mock.calls.length,
						leafInputSpy.mock.calls.length,
						leafOutputSpy.mock.calls.length,
						finalSpy.mock.calls.length,
						registrySpy.mock.calls.length,
						bindingSpy.mock.calls.length,
					]
					const next = history.next()
					expect(history.next()).toEqual(next)
					expect(history.#executions).toEqual(before)
					expect([
						inputSpy.mock.calls.length,
						outputSpy.mock.calls.length,
						leafInputSpy.mock.calls.length,
						leafOutputSpy.mock.calls.length,
						finalSpy.mock.calls.length,
						registrySpy.mock.calls.length,
						bindingSpy.mock.calls.length,
					]).toEqual(counts)
					if (next.length === 0) break
					const instruction = structuredClone(next[0]!)
					Reflect.set(next[0]!.stage, 'previous', 'caller instruction mutation')
					expect(history.next()[0]).toEqual(instruction)
					current = `I${records.length + 1}`
					records.push({
						id: current,
						run: instruction.run,
						scope: instruction.scope,
						stage: instruction.stage,
						turn: instruction.turn,
					})
				}
				expect(observations).toEqual([{ title: 'defaulted' }, { title: 'defaulted' }, { title: 'defaulted' }])
				expect(inputSpy).toHaveBeenCalledTimes(2)
				expect(outputSpy).toHaveBeenCalledTimes(2)
				expect(leafInputSpy).toHaveBeenCalledTimes(1)
				expect(leafOutputSpy).toHaveBeenCalledTimes(1)
				expect(finalSpy).toHaveBeenCalledTimes(1)
				expect(bindingSpy).toHaveBeenCalledTimes(3)
				expect(registrySpy).toHaveBeenCalledTimes(5)
				expect(records.at(-1)?.['processed']).toEqual(
					checkpoint({ status: 'success', value: { title: 'defaulted' } }),
				)
				vi.restoreAllMocks()
			})
			it('contains final Binding and output-validator exceptions at their owning phases without replay', async () => {
				const { Binding } = await import('./binding')
				const original = Node.from({
					input: v.string(),
					output: v.string(),
					run: () => {
						throw new Error('Must not replay')
					},
				})
				const pipeline = original.returns(v.boolean(), Binding.literal(true))
				const context = {
					registry: new Registry({
						backends: [
							{ load: () => ({ status: 'success', version: 'v1', exports: { Pipeline: pipeline } }) },
						],
					}),
					getChildResult: () => Promise.resolve({ status: 'none' as const }),
				}
				const checkpoint = (outcome: unknown) => ({ at: 'host checkpoint', outcome })
				const root = {
					id: 'I1',
					run: ['E1'],
					scope: [],
					stage: {
						type: 'initial',
						node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
						input: 'root',
					},
					turn: { type: 'start' },
					prepared: checkpoint({ status: 'success', value: 'root' }),
					returned: checkpoint({ status: 'success', value: 'saved' }),
					processed: checkpoint({ status: 'success', value: 'saved' }),
				}
				const record = {
					id: 'I2',
					run: ['E1'],
					scope: [],
					stage: { type: 'final', previous: 'I1' },
					turn: { type: 'start' },
				}
				const bindingSpy = vi.spyOn(await import('./binding'), 'evaluateBinding').mockImplementation(() => {
					throw new Error('secret binding diagnostic')
				})
				const failed = await InvocationHistory.compile(context, [root, record], 'I2')
				expect(failed.prepare()).toEqual({ status: 'success', value: undefined })
				expect(bindingSpy).not.toHaveBeenCalled()
				expect(await failed.run()).toEqual(executionFailure('Node run failed'))
				expect(failed.process()).toEqual(executionFailure('Node run failed'))
				expect(failed.next()).toEqual([])
				expect(await failed.run()).toBeNull()
				expect(bindingSpy).toHaveBeenCalledTimes(1)
				bindingSpy.mockRestore()
				const outputSpy = vi.spyOn(nodeDefinition(pipeline).publicOutput, 'validate').mockImplementation(() => {
					throw new Error('secret validator diagnostic')
				})
				const returned = await InvocationHistory.compile(
					context,
					[
						root,
						{
							...record,
							prepared: checkpoint({ status: 'success' }),
							returned: checkpoint({ status: 'success', value: true }),
						},
					],
					'I2',
				)
				expect(await returned.run()).toBeNull()
				expect(returned.process()).toEqual(executionFailure('Node processing failed'))
				expect(returned.#evidence().returned).toEqual({ status: 'success', value: true })
				expect(returned.process()).toBeNull()
				expect(returned.next()).toEqual([])
				expect(outputSpy).toHaveBeenCalledTimes(1)
				vi.restoreAllMocks()
			})
			it('processes nested producer error once and never invokes public aggregate or final validators', async () => {
				const { Binding } = await import('./binding')
				const child = Node.from({
					input: v.string(),
					output: v.string(),
					error: v.define<{ code?: string }, { code?: string }>(() => ({}), {
						schema: () => ({
							type: 'object',
							properties: { code: { type: 'string', default: 'origin' } },
							required: ['code'],
						}),
					}),
					run: () => ({ status: 'error', error: {} }),
				})
				const original = Node.from({
					input: v.string(),
					output: v.string(),
					run: () => ({ status: 'success', value: 'root' }),
				})
				const nested = original
					.step('child', child, Binding.literal('child'))
					.returns(v.boolean(), Binding.literal(true))
				const pipeline = original
					.step('nested', nested, Binding.literal('nested'))
					.returns(v.boolean(), Binding.literal(true))
				const errorSpy = vi.spyOn(nodeDefinition(child).error!, 'validate')
				const nestedFinalSpy = vi.spyOn(nodeDefinition(nested).publicOutput, 'validate')
				const outerFinalSpy = vi.spyOn(nodeDefinition(pipeline).publicOutput, 'validate')
				const context = {
					registry: new Registry({
						backends: [
							{ load: () => ({ status: 'success', version: 'v1', exports: { Pipeline: pipeline } }) },
						],
					}),
					getChildResult: () => Promise.resolve({ status: 'none' as const }),
				}
				const checkpoint = (outcome: unknown) => ({ at: 'host checkpoint', outcome })
				const records: Record<string, unknown>[] = [
					{
						id: 'I1',
						run: ['E1'],
						scope: [],
						stage: {
							type: 'initial',
							node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
							input: 'root',
						},
						turn: { type: 'start' },
					},
				]
				let current = 'I1'
				for (;;) {
					const record = records.find((record) => record['id'] === current)!
					const history = await InvocationHistory.compile(context, JSON.stringify(records), current)
					record['prepared'] = checkpoint(history.prepare())
					record['returned'] = checkpoint(await history.run())
					record['processed'] = checkpoint(history.process())
					const restored = await history.recompile(JSON.stringify(records))
					const next = restored.next()
					if (next.length === 0) {
						const canonical = restored.#execution()
						expect(canonical.root.steps.size).toBe(0)
						expect(canonical.invocations.get(current)?.processed).toEqual({
							status: 'error',
							error: { code: 'origin' },
						})
						expect(restored.process()).toBeNull()
						expect(restored.next()).toEqual([])
						break
					}
					const instruction = next[0]!
					current = `I${records.length + 1}`
					records.push({
						id: current,
						run: instruction.run,
						scope: instruction.scope,
						stage: instruction.stage,
						turn: instruction.turn,
					})
				}
				expect(errorSpy).toHaveBeenCalledTimes(1)
				expect(nestedFinalSpy).not.toHaveBeenCalled()
				expect(outerFinalSpy).not.toHaveBeenCalled()
				vi.restoreAllMocks()
			})
		}
	}

	recompile(invocations: unknown): Promise<InvocationHistory> {
		return InvocationHistory.compile(this.#context, invocations, this.#work.id)
	}
}
if (import.meta.vitest) {
	const { describe, expect, it, vi } = import.meta.vitest
	const leafAST = { type: 'reference', module: 'leaves', export: 'Leaf', version: 'v1' } as const
	const parentAST = { type: 'reference', module: 'parents', export: 'Parent', version: 'v1' } as const
	const failure = (message = 'Node returned an unsupported outcome') => ({
		status: 'failure',
		error: { code: 'execution', message },
	})
	function checkpoint<T>(outcome: T) {
		return { at: 'host', outcome }
	}
	function admission(node: PreparedNodeAST, input: unknown, id = 'I1', run: readonly string[] = ['E1']) {
		return {
			id,
			run,
			scope: [],
			stage: { type: 'initial', node, ...(input === undefined ? {} : { input }) },
			turn: { type: 'start' },
		}
	}
	function admit(instruction: InvocationInstruction, id: string) {
		switch (instruction.execution.type) {
			case 'admit':
				return {
					id,
					run: instruction.run,
					scope: instruction.scope,
					stage: { ...instruction.stage, node: instruction.execution.node },
					turn: instruction.turn,
				}
			case 'advance':
				return {
					id,
					run: instruction.run,
					scope: instruction.scope,
					stage: instruction.stage,
					turn: instruction.turn,
				}
			default:
				throw new Error('Invalid instruction')
		}
	}
	function family(exports: Record<string, Record<string, unknown>>, records: Record<string, unknown>[]) {
		const requests: unknown[] = []
		const registry = new Registry({
			backends: [
				{
					load(request) {
						requests.push(request)
						const module = exports[request.module]
						return module === undefined
							? { status: 'not-found' }
							: { status: 'success', version: 'v1', exports: module }
					},
				},
			],
		})
		const resolution = vi.spyOn(registry, 'resolve')
		const context = (run: readonly string[]): HistoryContext => ({
			registry,
			async getChildResult(id): Promise<ChildResult> {
				const parsed = validateInvocations(JSON.stringify(records))
				if (parsed instanceof PipeError) throw new Error('Invalid fixture history')
				const path = JSON.stringify([...run, id])
				const children = parsed.filter((record) => JSON.stringify(record.run) === path)
				const initial = children.find(
					(record) => record.stage.type === 'initial' && record.turn.type === 'start',
				)
				if (initial === undefined) return { status: 'none' }
				if (initial.stage.type !== 'initial' || !('node' in initial.stage)) throw new Error('Invalid admission')
				const resolved = await registry.resolve(initial.stage.node)
				if (resolved.status !== 'success') throw new Error('Missing fixture Node')
				const invocations = new Map(children.map((record) => [record.id, completedEvidence(record)]))
				const terminal = executionTerminal(nodeDefinition(resolved.node), {
					run: [...run, id],
					root: { steps: new Map(), nested: new Map() },
					invocations,
				})
				return structuredClone(terminal?.outcome ?? { status: 'pending' }) as ChildResult
			},
		})
		return { registry, requests, resolution, context }
	}
	async function drive(host: ReturnType<typeof family>, records: Record<string, unknown>[], id: string) {
		const record = records.find((record) => record['id'] === id)!
		const run = record['run'] as string[]
		let history = await InvocationHistory.compile(host.context(run), JSON.stringify(records), id)
		const prepared = history.prepare()
		if (prepared !== null) record['prepared'] = checkpoint(prepared)
		history = await history.recompile(JSON.stringify(records))
		const returned = await history.run()
		if (returned !== null) record['returned'] = checkpoint(returned)
		history = await history.recompile(JSON.stringify(records))
		expect(await history.run()).toBeNull()
		const resolutions = host.resolution.mock.calls.length
		const processed = history.process()
		expect(host.resolution).toHaveBeenCalledTimes(resolutions)
		if (processed !== null) record['processed'] = checkpoint(processed)
		history = await history.recompile(JSON.stringify(records))
		const next = history.next()
		const calls = host.requests.length
		const nextResolutions = host.resolution.mock.calls.length
		expect(history.next()).toEqual(next)
		expect(host.requests).toHaveLength(calls)
		expect(host.resolution).toHaveBeenCalledTimes(nextResolutions)
		return { history, prepared, returned, processed, next }
	}
	const leaf = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_context, invocation) => ({ status: 'success', value: invocation.input }),
	})

	async function requested(
		children: readonly { id: string; node: PreparedNodeAST; input?: JSONValue }[],
		child: unknown = leaf,
	) {
		let calls = 0
		const parent = Node.from({
			input: v.string(),
			output: v.string(),
			continuation: v.null(),
			run: (_context, invocation) => {
				calls += 1
				switch (invocation.type) {
					case 'start':
						return { status: 'callChildren', children, continuation: null }
					case 'resume':
						return { status: 'success', value: invocation.input }
					default:
						throw new Error('Invalid invocation')
				}
			},
		})
		const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
		const host = family({ parents: { Parent: parent }, leaves: { Leaf: child } }, records)
		const result = await drive(host, records, 'I1')
		return { host, records, result, calls: () => calls }
	}

	describe('actual detached child families', () => {
		it('joins grandchildren through their own parent turn, then resumes the exact outer requesting turn', async () => {
			const middleAST = { ...leafAST, export: 'Middle' }
			const events: unknown[] = []
			const middle = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.string(),
				async run(context, invocation) {
					events.push(structuredClone(invocation))
					switch (invocation.type) {
						case 'start':
							return {
								status: 'callChildren',
								children: [{ id: 'grandchild', node: leafAST, input: 'grand' }],
								continuation: 'middle continuation',
							}
						case 'resume':
							expect(await context.getChildResult('grandchild')).toEqual({
								status: 'success',
								value: 'grand',
							})
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const outer = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.string(),
				run: (_context, invocation) => {
					events.push(structuredClone(invocation))
					switch (invocation.type) {
						case 'start':
							return {
								status: 'callChildren',
								children: [{ id: 'middle', node: middleAST, input: 'middle' }],
								continuation: 'outer continuation',
							}
						case 'resume':
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const records: Record<string, unknown>[] = [admission(parentAST, 'outer')]
			const host = family({ parents: { Parent: outer }, leaves: { Middle: middle, Leaf: leaf } }, records)
			let id = 'I1'
			const instructions: InvocationInstruction[] = []
			for (;;) {
				const result = await drive(host, records, id)
				if (result.next.length === 0) break
				expect(result.next).toHaveLength(1)
				instructions.push(result.next[0]!)
				id = `I${records.length + 1}`
				records.push(admit(result.next[0]!, id))
			}
			expect(instructions.map((instruction) => [instruction.run, instruction.turn])).toEqual([
				[['E1', 'middle'], { type: 'start' }],
				[['E1', 'middle', 'grandchild'], { type: 'start' }],
				[['E1', 'middle'], { type: 'resume', from: 'I2' }],
				[['E1'], { type: 'resume', from: 'I1' }],
			])
			expect(events).toEqual([
				{ type: 'start', input: 'outer' },
				{ type: 'start', input: 'middle' },
				{ type: 'resume', input: 'middle', continuation: 'middle continuation' },
				{ type: 'resume', input: 'outer', continuation: 'outer continuation' },
			])
		})
		it('preserves earlier completed batches while processing a second batch and intervening wait without validator replay', async () => {
			const observations: unknown[] = []
			const continuation = v.define<{ phase?: number }, { phase?: number }>(() => ({}), {
				schema: () => ({
					type: 'object',
					properties: { phase: { type: 'integer', default: 1 } },
					required: ['phase'],
				}),
			})
			const parent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation,
				run: (_context, invocation) => {
					observations.push(structuredClone(invocation))
					switch (invocation.type) {
						case 'start':
							return {
								status: 'callChildren',
								children: [{ id: 'first', node: leafAST, input: 'first' }],
								continuation: {},
							}
						case 'resume':
							if (invocation.continuation.phase === 1)
								return {
									status: 'callChildren',
									children: [{ id: 'second', node: leafAST, input: 'second' }],
									continuation: { phase: 2 },
								}
							if (invocation.continuation.phase === 2)
								return { status: 'wait', duration: 1, continuation: { phase: 3 } }
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const inputSpy = vi.spyOn(nodeDefinition(parent).input, 'validate')
			const continuationSpy = vi.spyOn(nodeDefinition(parent).continuation!, 'validate')
			const outputSpy = vi.spyOn(nodeDefinition(leaf).output, 'validate')
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const host = family({ parents: { Parent: parent }, leaves: { Leaf: leaf } }, records)
			let id = 'I1'
			for (;;) {
				const result = await drive(host, records, id)
				if (result.next.length === 0) break
				id = `I${records.length + 1}`
				records.push(admit(result.next[0]!, id))
			}
			expect(observations).toEqual([
				{ type: 'start', input: 'original' },
				{ type: 'resume', input: 'original', continuation: { phase: 1 } },
				{ type: 'resume', input: 'original', continuation: { phase: 2 } },
				{ type: 'resume', input: 'original', continuation: { phase: 3 } },
			])
			expect(inputSpy).toHaveBeenCalledTimes(1)
			expect(continuationSpy).toHaveBeenCalledTimes(3)
			expect(outputSpy).toHaveBeenCalledTimes(2)
			vi.restoreAllMocks()
		})
		it('adopts full prepared sequence requests and all captured exact definitions without Registry access while processing/planning', async () => {
			const sequence: PreparedNodeAST = {
				type: 'sequence',
				input: { type: 'string' },
				output: { type: 'string' },
				returns: { bind: 'literal', value: 'sequence result' },
				definitions: {
					Leaf: leafAST,
					Unused: { ...leafAST, module: 'unused' },
					Inner: {
						type: 'sequence',
						output: true,
						returns: { bind: 'literal', value: null },
						steps: [{ id: 'leaf', type: 'Leaf', input: { bind: 'literal', value: 'inner' } }],
					},
				},
				steps: [{ id: 'nested', type: 'Inner' }],
			}
			const parent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: (_context, invocation) => {
					switch (invocation.type) {
						case 'start':
							return {
								status: 'callChildren',
								children: [{ id: 'sequence', node: sequence, input: 'initial' }],
								continuation: null,
							}
						case 'resume':
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const host = family(
				{ parents: { Parent: parent }, leaves: { Leaf: leaf }, unused: { Leaf: leaf } },
				records,
			)
			let id = 'I1'
			const first = await drive(host, records, id)
			expect(first.processed).toMatchObject({
				status: 'callChildren',
				children: [{ node: sequence, run: ['E1', 'sequence'] }],
			})
			id = 'C1'
			records.push(admit(first.next[0]!, id))
			for (;;) {
				const result = await drive(host, records, id)
				if (result.next[0]?.run.length === 1) {
					expect(result.processed).toEqual({ status: 'success', value: 'sequence result' })
					break
				}
				expect(result.next).toHaveLength(1)
				id = `C${records.length}`
				records.push(admit(result.next[0]!, id))
			}
			expect(host.requests).toContainEqual({ module: 'unused', version: 'v1' })
		})
		it.each(['error', 'preparation', 'runtime', 'interruption'] as const)(
			'joins actual terminal child %s without fabricated successful completion',
			async (mode) => {
				let executions = 0
				const child = Node.from({
					input: v.string(),
					output: v.string(),
					error: v.string(),
					run: () => {
						executions += 1
						if (mode === 'error') return { status: 'error', error: 'denied' }
						if (mode === 'runtime') throw new Error('private diagnostic')
						return { status: 'success', value: 'done' }
					},
				})
				const fixture = await requested(
					[{ id: 'child', node: leafAST, input: mode === 'preparation' ? null : 'input' }],
					child,
				)
				fixture.records.push(admit(fixture.result.next[0]!, 'C1'))
				let history
				if (mode === 'interruption') {
					fixture.records[1]!['processed'] = checkpoint({
						status: 'failure',
						error: { code: 'interruption', message: 'Invocation interrupted' },
					})
					history = await InvocationHistory.compile(
						fixture.host.context(['E1', 'child']),
						fixture.records,
						'C1',
					)
					expect(history.prepare()).toBeNull()
					expect(await history.run()).toBeNull()
					expect(history.process()).toBeNull()
				} else {
					const childResult = await drive(fixture.host, fixture.records, 'C1')
					history = childResult.history
					expect(childResult.processed?.status).toBe(mode === 'error' ? 'error' : 'failure')
					if (mode === 'preparation') expect(fixture.records[1]).not.toHaveProperty('returned')
				}
				expect(history.next()[0]?.turn).toEqual({ type: 'resume', from: 'I1' })
				expect(await fixture.host.context(['E1']).getChildResult('child')).toMatchObject({
					status: mode === 'error' ? 'error' : 'failure',
				})
				fixture.records.push(admit(history.next()[0]!, 'R1'))
				expect((await history.recompile(fixture.records)).next()).toEqual([])
				expect((await drive(fixture.host, fixture.records, 'R1')).processed).toEqual({
					status: 'success',
					value: 'original',
				})
				expect(executions).toBe(mode === 'preparation' || mode === 'interruption' ? 0 : 1)
				expect(fixture.calls()).toBe(2)
			},
		)
		it('admits all ten requests as one plan, ignores raw success, and joins the last fresh terminal checkpoint once', async () => {
			const children = Array.from({ length: 10 }, (_, index) => ({
				id: `C${index}`,
				node: leafAST,
				input: `input${index}`,
			}))
			const fixture = await requested(children)
			expect(fixture.result.next).toHaveLength(10)
			fixture.records.push(
				...fixture.result.next.map((instruction, index) => admit(instruction, `I${index + 2}`)),
			)
			const last = fixture.records[10]!
			let history = await InvocationHistory.compile(fixture.host.context(['E1', 'C9']), fixture.records, 'I11')
			last['prepared'] = checkpoint(history.prepare())
			last['returned'] = checkpoint(await history.run())
			history = await history.recompile(JSON.stringify(fixture.records))
			expect(history.next()).toEqual([])
			for (let index = 0; index < 9; index++)
				expect((await drive(fixture.host, fixture.records, `I${index + 2}`)).next).toEqual([])
			history = await history.recompile(JSON.stringify(fixture.records))
			last['processed'] = checkpoint(history.process())
			const fresh = await history.recompile(JSON.stringify(fixture.records))
			expect(fresh.next()).toHaveLength(1)
			expect(fresh.next()[0]?.turn).toEqual({ type: 'resume', from: 'I1' })
			fixture.records.push(admit(fresh.next()[0]!, 'Resume'))
			expect((await fresh.recompile(fixture.records)).next()).toEqual([])
		})
		it('admits independent children and joins only a complete nested waiting child with exactly one parent resume', async () => {
			const observations: unknown[] = []
			const parent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.object({ phase: v.string() }),
				async run(context, invocation) {
					observations.push(structuredClone(invocation))
					switch (invocation.type) {
						case 'start':
							return {
								status: 'callChildren',
								children: [
									{ id: ' a/b ', node: leafAST, input: 'first' },
									{ id: 'second', node: { ...leafAST, export: 'Nested' }, input: 'nested' },
								],
								continuation: { phase: 'join' },
							}
						case 'resume': {
							const one = await context.getChildResult(' a/b ')
							const two = await context.getChildResult('second')
							expect(await context.getChildResult('missing')).toEqual({ status: 'none' })
							expect(one).toEqual({ status: 'success', value: 'first' })
							expect(two).toEqual({ status: 'success', value: 'nested' })
							return { status: 'success', value: invocation.input }
						}
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const waiting = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: (_context, invocation) => {
					switch (invocation.type) {
						case 'start':
							return { status: 'wait', duration: 1, continuation: null }
						case 'resume':
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const nested = leaf.step(
				'inner',
				waiting.step('after', leaf, Binding.literal('after')),
				Binding.literal('inner'),
			)
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const host = family({ parents: { Parent: parent }, leaves: { Leaf: leaf, Nested: nested } }, records)
			const request = await drive(host, records, 'I1')
			expect(request.next).toHaveLength(2)
			expect(request.next.map((instruction) => instruction.execution.type)).toEqual(['admit', 'admit'])
			expect(request.returned).not.toHaveProperty('children.0.run')
			records.push(...request.next.map((instruction, index) => admit(instruction, `C${index}`)))
			expect((await request.history.recompile(records)).next()).toEqual([])
			expect((await drive(host, records, 'C0')).next).toEqual([])
			let id = 'C1'
			let terminal
			for (;;) {
				const result = await drive(host, records, id)
				if (result.next[0]?.run.length === 1) {
					terminal = result
					break
				}
				expect(result.next).toHaveLength(1)
				expect(result.next[0]?.run).toEqual(['E1', 'second'])
				expect(await host.context(['E1']).getChildResult('second')).toEqual({ status: 'pending' })
				id = `C${records.length}`
				records.push(admit(result.next[0]!, id))
			}
			expect(terminal.next).toEqual([
				{
					execution: { type: 'advance' },
					run: ['E1'],
					scope: [],
					stage: { type: 'initial' },
					turn: { type: 'resume', from: 'I1' },
				},
			])
			records.push(admit(terminal.next[0]!, 'R1'))
			expect((await terminal.history.recompile(records)).next()).toEqual([])
			const resumed = await drive(host, records, 'R1')
			expect(resumed.prepared).toBeNull()
			expect(resumed.processed).toEqual({ status: 'success', value: 'original' })
			expect(resumed.next).toEqual([])
			expect(observations).toEqual([
				{ type: 'start', input: 'original' },
				{ type: 'resume', input: 'original', continuation: { phase: 'join' } },
			])
		})
	})

	describe('family lineage validation', () => {
		it('rejects multiple processed requesters and conflicting exact definition names even without child admissions', async () => {
			const fixture = await requested([{ id: 'child', node: leafAST, input: 'input' }])
			fixture.records.push(admit(fixture.result.next[0]!, 'C1'))
			const child = await drive(fixture.host, fixture.records, 'C1')
			fixture.records.push(admit(child.next[0]!, 'R1'))
			const duplicate = fixture.records[2]!
			duplicate['returned'] = fixture.records[0]!['returned']
			duplicate['processed'] = fixture.records[0]!['processed']
			await expect(
				InvocationHistory.compile(fixture.host.context(['E1']), fixture.records, 'R1'),
			).rejects.toThrow(new TypeError('Invalid invocation history'))
			const changed = structuredClone(fixture.records[0]!)
			const call = (changed['processed'] as { outcome: { children: { node: unknown }[] } }).outcome
			call.children[0]!.node = { ...leafAST, export: 'Other' }
			await expect(InvocationHistory.compile(fixture.host.context(['E1']), [changed], 'I1')).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		})
		it('rejects child IDs reused from nested scopes after an earlier successful requesting stage', async () => {
			const request = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: (_context, invocation) => {
					switch (invocation.type) {
						case 'start':
							return {
								status: 'callChildren',
								children: [{ id: 'same', node: leafAST, input: 'child' }],
								continuation: null,
							}
						case 'resume':
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			const pipeline = request.step(
				'nested',
				leaf.step('request', request, Binding.literal('nested request')),
				Binding.literal('nested'),
			)
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const host = family({ parents: { Parent: pipeline }, leaves: { Leaf: leaf } }, records)
			let id = 'I1'
			for (;;) {
				const result = await drive(host, records, id)
				if (result.processed?.status === 'failure') {
					expect(result.processed).toEqual(failure())
					expect(records.at(-1)).toMatchObject({
						scope: ['nested'],
						stage: { type: 'step', stepId: 'request' },
					})
					break
				}
				id = `I${records.length + 1}`
				records.push(admit(result.next[0]!, id))
			}
		})
		it('rejects missing/raw-only/conflicting request admission and premature resumes, accepting order-independent exact JSON values', async () => {
			const input = { z: 'exact', a: { b: 2, a: 1 } }
			const fixture = await requested([{ id: 'child', node: leafAST, input }])
			const child = admit(fixture.result.next[0]!, 'C1')
			const resume: InvocationInstruction = {
				execution: { type: 'advance' },
				run: ['E1'],
				scope: [],
				stage: { type: 'initial' },
				turn: { type: 'resume', from: 'I1' },
			}
			const parent = fixture.records[0]!
			const rawParent = { ...parent }
			delete rawParent['processed']
			for (const invalid of [
				[child],
				[rawParent, child],
				[parent, { ...child, stage: { ...child.stage, input: 'wrong' } }],
				[
					parent,
					{ ...child, stage: { ...child.stage, node: { ...leafAST, export: 'Parent', module: 'parents' } } },
				],
				[parent, { ...child, run: ['E1', 'wrong'] }],
				[parent, { ...child, run: ['other', 'child'] }],
				[parent, child, { ...child, id: 'competing' }],
				[parent, admit(resume, 'R1')],
				[parent, child, admit(resume, 'R1')],
			])
				await expect(
					InvocationHistory.compile(
						fixture.host.context(['E1']),
						invalid,
						invalid.some((record) => record.id === 'C1') ? 'C1' : 'R1',
					),
				).rejects.toThrow(new TypeError('Invalid invocation history'))
			const malformedParent = structuredClone(parent)
			Reflect.set((malformedParent['processed'] as { outcome: { children: unknown[] } }).outcome, 'children', [
				{ id: 'child', node: leafAST, input, run: ['E1', 'wrong'] },
			])
			await expect(
				InvocationHistory.compile(fixture.host.context(['E1']), [malformedParent, child], 'C1'),
			).rejects.toThrow(new TypeError('Invalid invocation history'))
			const duplicate = structuredClone(parent)
			const raw = (duplicate['returned'] as { outcome: { children: unknown[] } }).outcome
			raw.children.push({ id: 'child', node: leafAST, input })
			const processed = (duplicate['processed'] as { outcome: { children: unknown[] } }).outcome
			processed.children.push({ id: 'child', node: leafAST, input, run: ['E1', 'child'] })
			await expect(
				InvocationHistory.compile(fixture.host.context(['E1']), [duplicate, child], 'C1'),
			).rejects.toThrow(new TypeError('Invalid invocation history'))
			const equivalent = {
				...child,
				stage: {
					...child.stage,
					node: { version: 'v1', export: 'Leaf', module: 'leaves', type: 'reference' },
					input: { a: { a: 1, b: 2 }, z: 'exact' },
				},
			}
			const history = await InvocationHistory.compile(
				fixture.host.context(['E1', 'child']),
				[equivalent, parent],
				'C1',
			)
			expect(history.canWork()).toBe(true)
			expect((await fixture.result.history.recompile(fixture.records)).next()).toHaveLength(1)
		})
		it('rejects IDs reused after child-call resume and later composition stages without rejecting identical IDs on different parents', async () => {
			const parent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: () => ({
					status: 'callChildren',
					children: [{ id: 'same', node: leafAST, input: 'child' }],
					continuation: null,
				}),
			})
			const stageParent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: (_context, invocation) => {
					switch (invocation.type) {
						case 'start':
							return {
								status: 'callChildren',
								children: [{ id: 'same', node: leafAST, input: 'child' }],
								continuation: null,
							}
						case 'resume':
							return { status: 'success', value: invocation.input }
						default:
							throw new Error('Invalid invocation')
					}
				},
			})
			for (const composed of [
				parent,
				leaf
					.step('request', stageParent, Binding.literal('request'))
					.step('again', stageParent, Binding.literal('again')),
			]) {
				const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
				const host = family({ parents: { Parent: composed }, leaves: { Leaf: leaf } }, records)
				let id = 'I1'
				for (;;) {
					const result = await drive(host, records, id)
					if (result.processed?.status === 'failure') {
						expect(result.processed).toEqual(failure())
						break
					}
					if (result.next[0]?.execution.type === 'admit') {
						id = `C${records.length}`
						records.push(admit(result.next[0], id))
					} else {
						id = `R${records.length}`
						records.push(admit(result.next[0]!, id))
					}
				}
			}
			const records: Record<string, unknown>[] = [
				admission(parentAST, 'one', 'P1', ['E1']),
				admission(parentAST, 'two', 'P2', ['E2']),
			]
			const host = family({ parents: { Parent: parent }, leaves: { Leaf: leaf } }, records)
			for (const id of ['P1', 'P2']) {
				const result = await drive(host, records, id)
				expect(result.processed?.status).toBe('callChildren')
				records.push(admit(result.next[0]!, `C${id}`))
			}
			expect((await drive(host, records, 'CP1')).next[0]?.run).toEqual(['E1'])
			expect((await drive(host, records, 'CP2')).next[0]?.run).toEqual(['E2'])
		})
	})

	describe('child-call and full UTF-8 payload boundaries', () => {
		it('accepts the exact shared resume-envelope byte boundary and rejects one byte more before authored execution', async () => {
			const input = 'original'
			const overhead = new TextEncoder().encode(
				JSON.stringify({ type: 'resume', input, continuation: '' }),
			).byteLength
			for (const extra of [0, 1]) {
				const continuation = 'a'.repeat(1_048_576 - overhead + extra)
				let calls = 0
				const parent = Node.from({
					input: v.string(),
					output: v.string(),
					continuation: v.string(),
					run: (_context, invocation) => {
						calls += 1
						switch (invocation.type) {
							case 'start':
								return { status: 'wait', duration: 1, continuation }
							case 'resume':
								return { status: 'success', value: invocation.input }
							default:
								throw new Error('Invalid invocation')
						}
					},
				})
				const records: Record<string, unknown>[] = [admission(parentAST, input)]
				const host = family({ parents: { Parent: parent } }, records)
				const first = await drive(host, records, 'I1')
				if (first.processed?.status !== 'wait') throw new Error('Expected valid initial wait')
				records.push(admit(first.next[0]!, 'R1'))
				const resumed = await drive(host, records, 'R1')
				expect(resumed.processed).toEqual(
					extra === 0 ? { status: 'success', value: input } : failure('Node payload exceeds limit'),
				)
				expect(calls).toBe(extra === 0 ? 2 : 1)
			}
		})
		it.each(['initial', 'final'] as const)(
			'accepts exact evaluated %s output bytes after defaulting and preserves raw evidence on one-byte excess',
			async (stage) => {
				const overhead = new TextEncoder().encode(JSON.stringify({ value: '' })).byteLength
				for (const extra of [0, 1]) {
					const value = 'a'.repeat(1_048_576 - overhead + extra)
					const contract = v.define<{ value?: string }, { value?: string }>(() => ({}), {
						schema: () => ({
							type: 'object',
							properties: { value: { type: 'string', default: value } },
							required: ['value'],
						}),
					})
					const empty = v.define<{ value?: string }, { value?: string }>(() => ({}), { schema: () => ({}) })
					const parent = Node.from({
						input: empty,
						output: stage === 'initial' ? contract : empty,
						run: () => ({ status: 'success', value: {} }),
					})
					const selected = stage === 'final' ? parent.returns(contract, Binding.literal({})) : parent
					const records: Record<string, unknown>[] = [admission(parentAST, {})]
					const host = family({ parents: { Parent: selected } }, records)
					let result = await drive(host, records, 'I1')
					if (stage === 'final') {
						records.push(admit(result.next[0]!, 'F1'))
						result = await drive(host, records, 'F1')
					}
					expect(result.returned).toEqual({ status: 'success', value: {} })
					expect(result.processed).toEqual(
						extra === 0 ? { status: 'success', value: { value } } : failure('Node payload exceeds limit'),
					)
				}
			},
		)
		it('contains authored live Nodes and recursive child-call continuation exceptions at their owning phases', async () => {
			const live = Node.from({
				input: v.string(),
				output: v.string(),
				run: () => ({ status: 'success', value: 'live' }),
			})
			const parent: unknown = Reflect.apply(Node.from, Node, [
				{
					input: v.string(),
					output: v.string(),
					continuation: v.null(),
					run: () => ({ status: 'callChildren', children: [{ id: 'live', node: live }], continuation: null }),
				},
			])
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const result = await drive(family({ parents: { Parent: parent } }, records), records, 'I1')
			expect(result.processed).toEqual(failure())
			expect(result.next).toEqual([])
			const recursive = v.define<JSONValue, JSONValue>(() => ({}), {
				schema: () => ({ type: 'object', properties: { next: { $ref: '#' } } }),
			})
			const node = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: recursive,
				run: () => ({ status: 'callChildren', children: [{ id: 'child', node: leafAST }], continuation: {} }),
			})
			const cyclic: { next?: unknown } = {}
			cyclic.next = cyclic
			const raw = { status: 'callChildren', children: [{ id: 'child', node: leafAST }], continuation: cyclic }
			const forged = [
				{
					...admission(parentAST, 'original'),
					prepared: checkpoint({ status: 'success', value: 'original' }),
					returned: checkpoint(raw),
				},
			]
			const history = await InvocationHistory.compile(
				family({ parents: { Parent: node } }, []).context(['E1']),
				forged,
				'I1',
			)
			expect(history.process()).toEqual(failure('Node processing failed'))
			expect(raw.continuation.next).toBe(cyclic)
		})
		it('accepts an exactly capped raw child-call envelope without charging deterministic lineage as authored payload', async () => {
			const envelope = (input: string) => ({
				status: 'callChildren',
				children: [{ id: 'child', node: leafAST, input }],
				continuation: null,
			})
			const overhead = new TextEncoder().encode(JSON.stringify(envelope(''))).byteLength
			const input = 'a'.repeat(1_048_576 - overhead)
			expect(new TextEncoder().encode(JSON.stringify(envelope(input))).byteLength).toBe(1_048_576)
			const fixture = await requested([{ id: 'child', node: leafAST, input }])
			expect(fixture.result.processed?.status).toBe('callChildren')
			expect(fixture.result.next).toHaveLength(1)
		})
		it('rejects an oversized combined resume envelope while individually fitting input and continuation never replay the callback', async () => {
			let calls = 0
			const input = 'i'.repeat(600_000)
			const continuation = 'c'.repeat(600_000)
			expect(new TextEncoder().encode(JSON.stringify(input)).byteLength).toBeLessThan(1_048_576)
			expect(new TextEncoder().encode(JSON.stringify(continuation)).byteLength).toBeLessThan(1_048_576)
			const parent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.string(),
				run: () => {
					calls += 1
					return { status: 'wait', duration: 1, continuation }
				},
			})
			const records: Record<string, unknown>[] = [admission(parentAST, input)]
			const host = family({ parents: { Parent: parent } }, records)
			const first = await drive(host, records, 'I1')
			expect(first.processed?.status).toBe('wait')
			records.push(admit(first.next[0]!, 'R1'))
			const second = await drive(host, records, 'R1')
			expect(second.processed).toEqual(failure('Node payload exceeds limit'))
			expect(calls).toBe(1)
		})
		it('rejects the complete child-return envelope rather than partially admitting individually fitting children', async () => {
			let calls = 0
			const input = 'é'.repeat(270_000)
			const parent = Node.from({
				input: v.string(),
				output: v.string(),
				continuation: v.null(),
				run: () => {
					calls += 1
					return {
						status: 'callChildren',
						children: [
							{ id: 'one', node: leafAST, input },
							{ id: 'two', node: leafAST, input },
						],
						continuation: null,
					}
				},
			})
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const result = await drive(family({ parents: { Parent: parent } }, records), records, 'I1')
			expect(result.returned).toEqual(failure('Node payload exceeds limit'))
			expect(result.processed).toEqual(failure('Node payload exceeds limit'))
			expect(result.next).toEqual([])
			expect(calls).toBe(1)
		})
		it.each(['input', 'output', 'continuation', 'final'] as const)(
			'contains actual %s default expansion beyond the byte cap without producer replay',
			async (boundary) => {
				const expanded = 'é'.repeat(530_000)
				const contract = v.define<{ value?: string }, { value?: string }>(() => ({}), {
					schema: () => ({
						type: 'object',
						properties: { value: { type: 'string', default: expanded } },
						required: ['value'],
					}),
				})
				let calls = 0
				const parent = Node.from({
					input:
						boundary === 'input'
							? contract
							: v.define<{ value?: string }, { value?: string }>(() => ({}), { schema: () => ({}) }),
					output:
						boundary === 'output'
							? contract
							: v.define<{ value?: string }, { value?: string }>(() => ({}), { schema: () => ({}) }),
					continuation: contract,
					run: () => {
						calls += 1
						return boundary === 'continuation'
							? { status: 'wait', duration: 1, continuation: {} }
							: { status: 'success', value: {} }
					},
				})
				const records: Record<string, unknown>[] = [admission(parentAST, {})]
				const selected = boundary === 'final' ? parent.returns(contract, Binding.literal({})) : parent
				const host = family({ parents: { Parent: selected } }, records)
				let result = await drive(host, records, 'I1')
				if (boundary === 'final') {
					records.push(admit(result.next[0]!, 'F1'))
					result = await drive(host, records, 'F1')
				}
				expect(result.processed).toEqual(
					failure(boundary === 'input' ? 'Node preparation failed' : 'Node payload exceeds limit'),
				)
				if (boundary !== 'input')
					expect(result.returned).toEqual(
						boundary === 'continuation'
							? { status: 'wait', duration: 1, continuation: {} }
							: { status: 'success', value: {} },
					)
				else expect(records[0]).not.toHaveProperty('returned')
				expect(calls).toBe(boundary === 'input' ? 0 : 1)
				expect(result.next).toEqual([])
			},
		)
		it('bounds evaluated input before validation and distinguishes absent/null child input after JSON roundtrip', async () => {
			let calls = 0
			const acceptsAbsence = Node.from({
				input: v.define<JSONValue, JSONValue>(() => null, { schema: () => ({}) }),
				output: v.null(),
				run: (_context, invocation) => {
					calls += 1
					expect(invocation.input).toBeUndefined()
					return { status: 'success', value: null }
				},
			})
			const fixture = await requested([{ id: 'absent', node: leafAST }], acceptsAbsence)
			expect(fixture.result.next[0]?.stage).not.toHaveProperty('input')
			fixture.records.push(admit(fixture.result.next[0]!, 'C1'))
			expect((await drive(fixture.host, fixture.records, 'C1')).processed).toEqual({
				status: 'success',
				value: null,
			})
			expect(calls).toBe(1)
			const invalid = await requested([{ id: 'null', node: leafAST, input: null }])
			invalid.records.push(admit(invalid.result.next[0]!, 'C1'))
			expect((await drive(invalid.host, invalid.records, 'C1')).prepared?.status).toBe('failure')
			const records: Record<string, unknown>[] = [admission(leafAST, 'a'.repeat(1_048_575))]
			const large = await drive(family({ leaves: { Leaf: leaf } }, records), records, 'I1')
			expect(large.prepared).toEqual(failure('Node preparation failed'))
			expect(large.returned).toBeNull()
		})
		it.each([
			{ status: 'callChildren', children: [], continuation: null },
			{
				status: 'callChildren',
				children: Array.from({ length: 11 }, (_, index) => ({ id: String(index), node: leafAST })),
				continuation: null,
			},
			{ status: 'callChildren', children: [{ id: ' ', node: leafAST }], continuation: null },
			{
				status: 'callChildren',
				children: [
					{ id: 'one', node: leafAST },
					{ id: 'one', node: leafAST },
				],
				continuation: null,
			},
			{
				status: 'callChildren',
				children: [{ id: 'one', node: { ...leafAST, selector: 'stable' } }],
				continuation: null,
			},
			{
				status: 'callChildren',
				children: [{ id: 'one', node: { type: 'sequence', output: true, returns: { bind: 'input' } } }],
				continuation: null,
			},
			{
				status: 'callChildren',
				children: [
					{
						id: 'one',
						node: {
							type: 'sequence',
							output: true,
							returns: { bind: 'literal', value: true },
							steps: [{ id: 'step', type: 'Missing' }],
						},
					},
				],
				continuation: null,
			},
			{
				status: 'callChildren',
				children: [
					{
						id: 'one',
						node: {
							type: 'sequence',
							output: { type: 'misspelled' },
							returns: { bind: 'literal', value: true },
						},
					},
				],
				continuation: null,
			},
			{
				status: 'callChildren',
				children: [
					{
						id: 'one',
						node: {
							type: 'sequence',
							output: true,
							returns: { bind: 'literal', value: true },
							definitions: {
								Cycle: {
									type: 'sequence',
									output: true,
									returns: { bind: 'literal', value: true },
									steps: [{ id: 'cycle', type: 'Cycle' }],
								},
							},
						},
					},
				],
				continuation: null,
			},
			{ status: 'callChildren', children: [{ id: 'one', node: leafAST, extra: 'private' }], continuation: null },
			{ status: 'callChildren', children: [{ id: 'one', node: leafAST }], continuation: null, extra: 'private' },
		])('keeps malformed authored request raw while settling a safe atomic failure %#', async (raw) => {
			const parent: unknown = Reflect.apply(Node.from, Node, [
				{ input: v.string(), output: v.string(), continuation: v.null(), run: () => raw },
			])
			const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
			const host = family({ parents: { Parent: parent } }, records)
			const result = await drive(host, records, 'I1')
			expect(result.returned).toEqual(raw)
			expect(result.processed).toEqual(failure())
			expect(result.next).toEqual([])
			const forged = [{ ...records[0], processed: checkpoint(raw) }]
			await expect(InvocationHistory.compile(host.context(['E1']), forged, 'I1')).rejects.toThrow(
				new TypeError('Invalid invocation history'),
			)
		})
		it('defaults child-call continuation once on a detached copy and rejects its own validator boundary', async () => {
			const contract = v.define<{ phase?: string }, { phase?: string }>(() => ({}), {
				schema: () => ({
					type: 'object',
					properties: { phase: { type: 'string', default: 'ready' } },
					required: ['phase'],
				}),
			})
			for (const continuation of [{}, { phase: 1 }]) {
				const raw = { status: 'callChildren', children: [{ id: 'one', node: leafAST }], continuation }
				const parent: unknown = Reflect.apply(Node.from, Node, [
					{ input: v.string(), output: v.string(), continuation: contract, run: () => raw },
				])
				const records: Record<string, unknown>[] = [admission(parentAST, 'original')]
				const host = family({ parents: { Parent: parent } }, records)
				const result = await drive(host, records, 'I1')
				expect(result.returned).toEqual(raw)
				if ('phase' in continuation)
					expect(result.processed).toEqual({
						status: 'failure',
						error: { code: 'validation', boundary: 'continuation', message: 'Node validation failed' },
					})
				else
					expect(result.processed).toEqual({
						status: 'callChildren',
						children: [{ id: 'one', node: leafAST, run: ['E1', 'one'] }],
						continuation: { phase: 'ready' },
					})
			}
		})
		it.each(
			['a', 'é', '😀'].flatMap((character) =>
				(['input', 'return'] as const).map((channel) => ({ character, channel })),
			),
		)(
			'measures exact $channel compact UTF-8 bytes including punctuation for $character',
			async ({ character, channel }) => {
				const cap = 1_048_576
				const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength

				const envelope = (value: string) =>
					channel === 'input' ? { type: 'start', input: value } : { status: 'success', value }
				const overhead = bytes(envelope(''))
				const width = bytes(character) - 2
				const length = Math.floor((cap - overhead) / width)
				const exact = character.repeat(length) + 'a'.repeat(cap - overhead - length * width)
				expect(bytes(envelope(exact))).toBe(cap)
				for (const extra of ['', 'a']) {
					let calls = 0
					const parent = Node.from({
						input: v.string(),
						output: v.string(),
						run: () => {
							calls += 1
							return { status: 'success', value: channel === 'return' ? exact + extra : 'done' }
						},
					})
					const records: Record<string, unknown>[] = [
						admission(parentAST, channel === 'input' ? exact + extra : 'small'),
					]
					const result = await drive(family({ parents: { Parent: parent } }, records), records, 'I1')
					expect(result.processed?.status).toBe(extra === '' ? 'success' : 'failure')
					expect(calls).toBe(channel === 'input' && extra !== '' ? 0 : 1)
					if (extra !== '') expect(result.processed).toEqual(failure('Node payload exceeds limit'))
				}
			},
		)
	})
}
