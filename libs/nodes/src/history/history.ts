import { PipeError, v } from 'valleyed'

import { BindingEvaluationError } from '../binding'
import { Node, nodeDefinition } from '../node'
import type { ChildResult, RunContext } from '../node'
import { Registry } from '../registry'
import { resolveExecutions, validateExecutions } from './compilation'
import {
	completedEvidence,
	original,
	publish,
	scopeData,
	scopeDefinition,
	type Definition,
	type Evidence,
	type Execution,
} from './evidence'
import { bindingFailure, executionFailure, finalReturn, evaluateOutcome, evaluateStepInput } from './execution'
import { captureHistory } from './history-input'
import { payloadFits } from './payload'
import {
	childrenReady,
	executionTerminal,
	parentResume,
	resumeAdmitted,
	resumeInstruction,
	successor,
} from './progression'
import type { InvocationInstruction, PreparationOutcome, ProcessedOutcome, RawOutcome } from './record-types'
import { rawOutcome } from './records'

export type HistoryContext = {
	registry: Registry
	getChildResult(id: string): Promise<ChildResult>
}

const validateRaw = v.compile(rawOutcome)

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
			const definition = this.#definition()
			if (definition.input === undefined) {
				outcome = { status: 'success', value: undefined }
				this.#save({ ...evidence, prepared: outcome } as Evidence)
				return structuredClone(outcome)
			}
			let value: unknown
			switch (evidence.stage.type) {
				case 'initial':
					value = structuredClone(evidence.stage.input)
					break
				case 'step':
				case 'nested': {
					try {
						value = evaluateStepInput(this.#rootDefinition(), this.#execution(), evidence)
					} catch (error) {
						if (!(error instanceof BindingEvaluationError)) throw error
						outcome = bindingFailure()
						this.#save({ ...evidence, prepared: outcome } as Evidence)
						return structuredClone(outcome)
					}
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
			outcome = definition.input.validate(value)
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

	#invocation(definition: Definition, evidence: Evidence, input: unknown) {
		switch (evidence.turn.type) {
			case 'start':
				return {
					type: 'start',
					...(definition.input === undefined ? {} : { input: structuredClone(input) }),
				}
			case 'resume': {
				const from = this.#execution().invocations.get(evidence.turn.from)
				if (from?.processed?.status !== 'wait' && from?.processed?.status !== 'callChildren')
					throw new TypeError('Invalid invocation history')
				return {
					type: 'resume',
					...(definition.input === undefined ? {} : { input: structuredClone(input) }),
					continuation: structuredClone(from.processed.continuation),
				}
			}
			default:
				throw new TypeError('Invalid invocation history')
		}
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
						const invocation = this.#invocation(definition, evidence, input)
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
			processed = evaluateOutcome(definition, this.#execution(), evidence, evidence.returned)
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
				const pipeline = Node.sequence({
					input: v.object({ title: v.string() }),
					output: v.object({ done: v.boolean() }),
					returns: (b) => b.literal({ done: true }),
				})
					.step('initialWork', waiting, (b) => b.literal({ title: 'root' }))
					.step('leaf', waiting, (b) => b.literal({ title: 'leaf' }))
				const context = {
					registry: new Registry({
						backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { Work: pipeline } }) }],
					}),
					getChildResult: () => Promise.resolve({ status: 'none' as const }),
				}
				const inputSpy = vi.spyOn(nodeDefinition(waiting).input, 'validate')
				const continuationSpy = vi.spyOn(nodeDefinition(waiting).continuation!, 'validate')
				const outputSpy = vi.spyOn(nodeDefinition(waiting).output, 'validate')
				const bindingSpy = vi.spyOn(await import('../binding'), 'evaluateBinding')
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
						if (evidence.stage.type !== 'step') throw new Error('Expected authored step resume')
						const summary = scope.steps.get(evidence.stage.stepId)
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
				expect(bindingSpy).toHaveBeenCalledTimes(3)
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
						expect(local.steps.get(evidence.stage.stepId)?.output).toBe(
							evidence.processed?.status === 'success' ? evidence.processed.value : undefined,
						)
						break
					case 'final':
						if (evidence.scope.length > 0) {
							expect(canonical.root.steps.get('nested')?.input).toBe(local.initial?.input)
							expect(canonical.root.steps.get('nested')?.output).toBe(
								evidence.processed?.status === 'success' ? evidence.processed.value : undefined,
							)
							expect([...canonical.root.steps.keys()]).toEqual(['initialWork', 'nested'])
							expect([...local.steps.keys()]).toEqual(['initialWork', 'leaf'])
						}
						break
					default:
						throw new TypeError('Invalid invocation history')
				}
			}

			it('keeps canonical timestamp-free scope summaries linked to established evidence and next strictly read-only', async () => {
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
				const nested = Node.sequence({
					input: v.object({}),
					output: v.boolean(),
					returns: (b) => b.literal(true),
				})
					.step('initialWork', original, (b) => b.literal({}))
					.step('leaf', leaf, (b) => b.literal({}))
					.returns(v.boolean(), (b) => b.literal(true))
				const pipeline = Node.sequence({ input: v.object({}), output: payload, returns: (b) => b.literal({}) })
					.step('initialWork', original, (b) => b.literal({}))
					.step('nested', nested, (b) => b.literal({}))
				const bindingSpy = vi.spyOn(await import('../binding'), 'evaluateBinding')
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
				expect(bindingSpy).toHaveBeenCalledTimes(6)
				expect(registrySpy).toHaveBeenCalledTimes(7)
				expect(records.at(-1)?.['processed']).toEqual(
					checkpoint({ status: 'success', value: { title: 'defaulted' } }),
				)
				vi.restoreAllMocks()
			})
			it('contains final Binding and output-validator exceptions at their owning phases without replay', async () => {
				const original = Node.from({
					input: v.string(),
					output: v.string(),
					run: () => {
						throw new Error('Must not replay')
					},
				})
				const pipeline = Node.sequence({
					input: v.string(),
					output: v.boolean(),
					returns: (b) => b.literal(true),
				}).step('initialWork', original, (b) => b.literal('root'))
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
					id: 'I3',
					run: ['E1'],
					scope: [],
					stage: { type: 'final', previous: 'I2' },
					turn: { type: 'start' },
				}
				const bindingSpy = vi.spyOn(await import('../binding'), 'evaluateBinding').mockImplementation(() => {
					throw new Error('secret binding diagnostic')
				})
				const producer = {
					id: 'I2',
					run: ['E1'],
					scope: [],
					stage: { type: 'step', stepId: 'initialWork', previous: 'I1' },
					turn: { type: 'start' },
					prepared: checkpoint({ status: 'success', value: 'root' }),
					returned: checkpoint({ status: 'success', value: 'saved' }),
					processed: checkpoint({ status: 'success', value: 'saved' }),
				}
				const failed = await InvocationHistory.compile(context, [root, producer, record], 'I3')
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
						producer,
						{
							...record,
							prepared: checkpoint({ status: 'success' }),
							returned: checkpoint({ status: 'success', value: true }),
						},
					],
					'I3',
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
				const nested = Node.sequence({
					input: v.string(),
					output: v.boolean(),
					returns: (b) => b.literal(true),
				})
					.step('initialWork', original, (b) => b.literal('nested'))
					.step('child', child, (b) => b.literal('child'))
					.returns(v.boolean(), (b) => b.literal(true))
				const pipeline = Node.sequence({
					input: v.string(),
					output: v.boolean(),
					returns: (b) => b.literal(true),
				})
					.step('initialWork', original, (b) => b.literal('root'))
					.step('nested', nested, (b) => b.literal('nested'))
					.returns(v.boolean(), (b) => b.literal(true))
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
						expect([...canonical.root.steps.keys()]).toEqual(['initialWork'])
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
