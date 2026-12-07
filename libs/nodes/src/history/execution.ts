import { PipeError } from 'valleyed'

import { BindingEvaluationError, evaluateBinding } from '../binding'
import { nodeDefinition, type Failure } from '../node'
import { scopeData, scopeDefinition, usedChildIds, type Definition, type Evidence, type Execution } from './evidence'
import { payloadFits } from './payload'
import type { ProcessedOutcome, RawOutcome } from './record-types'
import { validateChildren, validateFailure, validateWait } from './records'

export function executionFailure(message: string): Failure {
	return { status: 'failure', error: { code: 'execution', message } }
}

export function bindingFailure(): {
	status: 'failure'
	error: { code: 'binding'; message: 'Binding evaluation failed' }
} {
	return { status: 'failure', error: { code: 'binding', message: 'Binding evaluation failed' } }
}

function bindingAccumulator(
	definition: Definition,
	execution: Execution,
	path: readonly string[],
	visibility: { input: boolean; steps: readonly string[] },
): unknown {
	const scope = scopeData(execution, path)
	if (visibility.input && scope.initial === undefined) throw new TypeError('Invalid invocation history')
	return {
		...(visibility.input ? { input: scope.initial!.input } : {}),
		steps: Object.fromEntries(
			visibility.steps.map((id) => {
				const step = definition.steps.find((candidate) => candidate.id === id)
				const value = scope.steps.get(id)
				if (step === undefined || value === undefined) throw new TypeError('Invalid invocation history')
				return [
					id,
					{
						...(nodeDefinition(step.node).input === undefined ? {} : { input: value.input }),
						output: value.output,
					},
				]
			}),
		),
	}
}

function validationFailure(boundary: 'input' | 'output' | 'error' | 'continuation'): Failure {
	return { status: 'failure', error: { code: 'validation', boundary, message: 'Node validation failed' } }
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

export function finalReturn(definition: Definition, execution: Execution, evidence: Evidence): RawOutcome {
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
		case 'binding': {
			const accumulator = bindingAccumulator(definition, execution, evidence.scope, finalizer.bindingVisibility)
			try {
				returned = { status: 'success', value: evaluateBinding(finalizer.binding, accumulator) }
			} catch (error) {
				if (!(error instanceof BindingEvaluationError)) throw error
				returned = bindingFailure()
			}
			break
		}
		default:
			throw new TypeError('Invalid invocation history')
	}
	return returned
}
export function evaluateStepInput(root: Definition, execution: Execution, evidence: Evidence): unknown {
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
	const definition = scopeDefinition(root, path)
	const step = definition.steps.find((step) => step.id === stepId)
	if (step === undefined) throw new TypeError('Invalid invocation history')
	return step.input === undefined
		? undefined
		: evaluateBinding(step.input, bindingAccumulator(definition, execution, path, step.bindingVisibility))
}

export function evaluateOutcome(
	definition: Definition,
	execution: Execution,
	evidence: Evidence,
	returned: RawOutcome,
): ProcessedOutcome {
	let processed: ProcessedOutcome
	const raw = payloadFits(returned) ? structuredClone(returned) : executionFailure('Node payload exceeds limit')
	switch (raw.status) {
		case 'success':
			processed = processSuccess(definition, evidence, raw, execution)
			break
		case 'error':
			processed = processError(definition, evidence, raw)
			break
		case 'failure': {
			const failure = validateFailure(raw)
			processed =
				failure instanceof PipeError ? executionFailure('Node returned an invalid failure payload') : failure
			break
		}
		case 'wait':
			processed = processWait(definition, evidence, raw)
			break
		case 'callChildren':
			processed = processChildren(definition, evidence, raw, execution)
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
	return processed
}
