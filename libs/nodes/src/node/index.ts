import { PipeError, v, type Pipe, type PipeCompiledFn, type PipeInput, type PipeOutput } from 'valleyed'

import {
	compileChildRequests,
	strictObjectPipe,
	type ChildRequest,
	type JSONCompatible,
	type JSONValue,
} from '../protocol'

export type { ChildRequest } from '../protocol'

export type ContractPipe = Pipe<unknown, unknown>
type EmptyPipe = Pipe<never, never>
const establishedNodes = new WeakSet<object>()
type ValidatedPipe<PipeType extends ContractPipe> =
	JSONCompatible<PipeInput<PipeType>> extends true
		? JSONCompatible<PipeOutput<PipeType>> extends true
			? PipeType
			: never
		: never

export type FailureDetails =
	| { code: 'validation'; boundary: 'input' | 'output' | 'error' | 'continuation'; message: 'Node validation failed' }
	| { code: 'execution'; message: string }

export type Success<Value> = { status: 'success'; value: Value }
export type DomainError<Value> = { status: 'error'; error: Value }
export type ExecutionFailure = { status: 'failure'; error: FailureDetails }
export type Wait<Continuation> = { status: 'wait'; duration: number; continuation: Continuation }
export type CallChildren<Continuation> = {
	status: 'callChildren'
	children: Record<string, ChildRequest>
	continuation: Continuation
}
export type ChildResult =
	| { status: 'success'; value: JSONValue | undefined }
	| { status: 'error'; error: JSONValue | undefined }
	| { status: 'failure'; error: FailureDetails }
	| { status: 'none' }
	| { status: 'pending' }

export type NodeOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> =
	| Success<PipeInput<OutputPipe>>
	| (ErrorPipe extends ContractPipe ? DomainError<PipeInput<ErrorPipe>> : never)
	| ExecutionFailure
	| (ContinuationPipe extends ContractPipe
			? Wait<PipeInput<ContinuationPipe>> | CallChildren<PipeInput<ContinuationPipe>>
			: never)
export type RawNodeOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> = NodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
export type ProcessedNodeOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> =
	| Success<PipeOutput<OutputPipe>>
	| (ErrorPipe extends ContractPipe ? DomainError<PipeOutput<ErrorPipe>> : never)
	| ExecutionFailure
	| (ContinuationPipe extends ContractPipe
			? Wait<PipeOutput<ContinuationPipe>> | CallChildren<PipeOutput<ContinuationPipe>>
			: never)
type ContractGate<Key extends string, PipeType extends ContractPipe | undefined> = PipeType extends ContractPipe
	? { [Field in Key]: ValidatedPipe<PipeType> }
	: { [Field in Key]?: never }
export type PreparedNodeInput<InputPipe extends ContractPipe | undefined> = InputPipe extends ContractPipe
	? { status: 'success'; input: PipeOutput<InputPipe> } | { status: 'failure'; error: FailureDetails }
	: { status: 'success' }
type Definition<
	OutputPipe extends ContractPipe | EmptyPipe,
	InputPipe extends ContractPipe | undefined,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> = {
	output: ValidatedPipe<OutputPipe>
	run(
		context: ExecutionContext<InputPipe extends ContractPipe ? PipeOutput<InputPipe> : undefined, ContinuationPipe>,
	):
		| RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		| Promise<RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>>
} & ContractGate<'input', InputPipe> &
	ContractGate<'error', ErrorPipe> &
	ContractGate<'continuation', ContinuationPipe>

export interface PreparationContext {
	getInput(): unknown
}

export interface ProcessingContext {
	getOutput(): unknown
}

export interface ExecutionContext<Input, ContinuationPipe extends ContractPipe | undefined = undefined> {
	getInput(): Input
	getTurn(): ContinuationPipe extends ContractPipe
		? { type: 'start' } | { type: 'resume'; continuation: PipeOutput<ContinuationPipe> }
		: { type: 'start' }
	getChildResult(id: string): Promise<ChildResult>
}

const nodeConstructionToken = Symbol('Node construction')

export class Node<
	InputPipe extends ContractPipe | undefined,
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined = undefined,
	ContinuationPipe extends ContractPipe | undefined = undefined,
> {
	private readonly compiledOutput: PipeCompiledFn<OutputPipe>
	private readonly compiledChildren: ReturnType<typeof compileChildRequests>
	private readonly compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined
	private readonly compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined
	private readonly compiledInput: PipeCompiledFn<InputPipe & ContractPipe> | undefined
	private readonly runDefinition: Definition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>['run']

	private constructor(
		token: typeof nodeConstructionToken,
		definition: Definition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>,
	) {
		if (token !== nodeConstructionToken) throw new TypeError('Invalid Node construction')
		if (typeof definition !== 'object' || definition === null) throw new TypeError('Invalid Node definition')
		const runDefinition = readDefinitionField(definition, 'run', 'Invalid Node definition')
		if (typeof runDefinition !== 'function') throw new TypeError('Invalid Node definition')
		const output = readDefinitionField(definition, 'output', 'Invalid Node output Pipe')
		if (!isPipe(output)) throw new TypeError('Invalid Node output Pipe')
		this.compiledOutput = compilePipe(output, 'output')
		this.compiledChildren = compileChildRequests()
		const error = readOptionalDefinitionField(definition, 'error', 'Invalid Node error Pipe')
		this.compiledError = error.present
			? compileOptionalPipe<ErrorPipe & ContractPipe>(error.value, 'error')
			: undefined
		const continuation = readOptionalDefinitionField(definition, 'continuation', 'Invalid Node continuation Pipe')
		this.compiledContinuation = continuation.present
			? compileOptionalPipe<ContinuationPipe & ContractPipe>(continuation.value, 'continuation')
			: undefined
		const input = readOptionalDefinitionField(definition, 'input', 'Invalid Node input Pipe')
		if (input.present) {
			if (!isPipe(input.value)) throw new TypeError('Invalid Node input Pipe')
			this.compiledInput = compilePipe(input.value, 'input')
		}

		try {
			this.runDefinition = Function.prototype.bind.call(runDefinition, undefined) as typeof this.runDefinition
		} catch {
			throw new TypeError('Invalid Node definition')
		}
	}

	static from<
		OutputPipe extends Pipe<unknown, unknown> | Pipe<never, never>,
		InputPipe extends Pipe<unknown, unknown> | undefined = undefined,
		ErrorPipe extends Pipe<unknown, unknown> | undefined = undefined,
		ContinuationPipe extends Pipe<unknown, unknown> | undefined = undefined,
	>(
		definition: {
			output: JSONCompatible<PipeInput<OutputPipe>> extends true
				? JSONCompatible<PipeOutput<OutputPipe>> extends true
					? OutputPipe
					: never
				: never
			run(
				context: ExecutionContext<
					InputPipe extends Pipe<unknown, unknown> ? PipeOutput<InputPipe> : undefined,
					ContinuationPipe
				>,
			):
				| RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
				| Promise<RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>>
		} & (InputPipe extends Pipe<unknown, unknown>
			? {
					input: JSONCompatible<PipeInput<InputPipe>> extends true
						? JSONCompatible<PipeOutput<InputPipe>> extends true
							? InputPipe
							: never
						: never
				}
			: { input?: never }) &
			(ErrorPipe extends Pipe<unknown, unknown>
				? {
						error: JSONCompatible<PipeInput<ErrorPipe>> extends true
							? JSONCompatible<PipeOutput<ErrorPipe>> extends true
								? ErrorPipe
								: never
							: never
					}
				: { error?: never }) &
			(ContinuationPipe extends Pipe<unknown, unknown>
				? {
						continuation: JSONCompatible<PipeInput<ContinuationPipe>> extends true
							? JSONCompatible<PipeOutput<ContinuationPipe>> extends true
								? ContinuationPipe
								: never
							: never
					}
				: { continuation?: never }),
	): Node<InputPipe, OutputPipe, ErrorPipe, ContinuationPipe> {
		const node = new Node<InputPipe, OutputPipe, ErrorPipe, ContinuationPipe>(nodeConstructionToken, definition)
		establishedNodes.add(node)
		return node
	}

	prepare = (context: PreparationContext): PreparedNodeInput<InputPipe> => {
		if (!this.compiledInput) return { status: 'success' } as PreparedNodeInput<InputPipe>
		try {
			const parsed = this.compiledInput(context.getInput())
			if (parsed instanceof PipeError)
				return {
					status: 'failure',
					error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
				} as PreparedNodeInput<InputPipe>
			return { status: 'success', input: parsed } as PreparedNodeInput<InputPipe>
		} catch {
			return {
				status: 'failure',
				error: { code: 'execution', message: 'Node preparation failed' },
			} as PreparedNodeInput<InputPipe>
		}
	}

	run = async (
		context: ExecutionContext<InputPipe extends ContractPipe ? PipeOutput<InputPipe> : undefined, ContinuationPipe>,
	): Promise<RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>> => {
		try {
			const authored = await this.runDefinition(context)
			if (typeof authored !== 'object' || authored === null) return unsupportedOutcome()
			switch (authored.status) {
				case 'success':
				case 'error':
				case 'failure':
				case 'wait':
				case 'callChildren':
					return authored
				default:
					return unsupportedOutcome()
			}
		} catch {
			return { status: 'failure', error: { code: 'execution', message: 'Node run failed' } }
		}
	}

	process = (context: ProcessingContext): ProcessedNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> => {
		try {
			return processOutcome(
				context.getOutput(),
				this.compiledOutput,
				this.compiledError,
				this.compiledContinuation,
				this.compiledChildren,
			)
		} catch {
			return { status: 'failure', error: { code: 'execution', message: 'Node processing failed' } }
		}
	}
}

export function isEstablishedNode(
	value: unknown,
): value is Node<ContractPipe | undefined, ContractPipe, ContractPipe | undefined, ContractPipe | undefined> {
	return typeof value === 'object' && value !== null && establishedNodes.has(value)
}

function compilePipe<PipeType extends ContractPipe>(
	pipe: PipeType,
	boundary: 'input' | 'output',
): PipeCompiledFn<PipeType> {
	try {
		return v.compile(pipe)
	} catch {
		throw new TypeError(`Invalid Node ${boundary} Pipe`)
	}
}

function compileOptionalPipe<PipeType extends ContractPipe>(
	pipe: unknown,
	boundary: 'error' | 'continuation',
): PipeCompiledFn<PipeType> {
	if (!isPipe(pipe)) throw new TypeError(`Invalid Node ${boundary} Pipe`)
	try {
		return v.compile(pipe)
	} catch {
		throw new TypeError(`Invalid Node ${boundary} Pipe`)
	}
}

const unknownValuePipe = v.any<unknown>()

const successOutcomePipe = strictObjectPipe({ status: v.eq('success'), value: unknownValuePipe })
const domainErrorOutcomePipe = strictObjectPipe({ status: v.eq('error'), error: unknownValuePipe })
const failureOutcomePipe = strictObjectPipe({ status: v.eq('failure'), error: unknownValuePipe })
const waitOutcomePipe = strictObjectPipe({
	status: v.eq('wait'),
	duration: v.number().pipe(v.gt(0), v.lt(Infinity)),
	continuation: unknownValuePipe,
})
const callChildrenOutcomePipe = strictObjectPipe({
	status: v.eq('callChildren'),
	children: unknownValuePipe,
	continuation: unknownValuePipe,
})
const validationFailureDetailsPipe = strictObjectPipe({
	code: v.eq('validation'),
	boundary: v.in(['input', 'output', 'error', 'continuation']),
	message: v.eq('Node validation failed'),
})
const executionFailureDetailsPipe = strictObjectPipe({ code: v.eq('execution'), message: v.string() })

function unsupportedOutcome(): ExecutionFailure {
	return { status: 'failure', error: { code: 'execution', message: 'Node returned an unsupported outcome' } }
}

function validationFailure(boundary: 'input' | 'output' | 'error' | 'continuation'): ExecutionFailure {
	return { status: 'failure', error: { code: 'validation', boundary, message: 'Node validation failed' } }
}

function processOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	raw: unknown,
	compiledOutput: PipeCompiledFn<OutputPipe>,
	compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
	compiledChildren: ReturnType<typeof compileChildRequests>,
): ProcessedNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	if (typeof raw !== 'object' || raw === null || !('status' in raw)) return unsupportedOutcome()
	const outcome = raw as Record<string, unknown>
	switch (outcome.status) {
		case 'success':
			return processSuccess(raw, outcome, compiledOutput)
		case 'error':
			return processDomainError(raw, outcome, compiledError) as ProcessedNodeOutcome<
				OutputPipe,
				ErrorPipe,
				ContinuationPipe
			>
		case 'failure':
			return processFailure(raw, outcome)
		case 'wait':
			return processWait(raw, outcome, compiledContinuation) as ProcessedNodeOutcome<
				OutputPipe,
				ErrorPipe,
				ContinuationPipe
			>
		case 'callChildren':
			return processCallChildren(raw, outcome, compiledContinuation, compiledChildren) as ProcessedNodeOutcome<
				OutputPipe,
				ErrorPipe,
				ContinuationPipe
			>
		default:
			return unsupportedOutcome()
	}
}

function processSuccess<OutputPipe extends ContractPipe>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledOutput: PipeCompiledFn<OutputPipe>,
): Success<PipeOutput<OutputPipe>> | ExecutionFailure {
	if (!v.validate(successOutcomePipe, raw).valid || !('value' in outcome)) return unsupportedOutcome()
	const parsed = compiledOutput(outcome.value)
	if (parsed instanceof PipeError) return validationFailure('output')
	return { status: 'success', value: parsed }
}

function processDomainError<ErrorPipe extends ContractPipe | undefined>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined,
): DomainError<PipeOutput<ErrorPipe & ContractPipe>> | ExecutionFailure {
	if (!compiledError || !v.validate(domainErrorOutcomePipe, raw).valid || !('error' in outcome))
		return unsupportedOutcome()
	const parsed = compiledError(outcome.error)
	if (parsed instanceof PipeError) return validationFailure('error')
	return { status: 'error', error: parsed }
}

function processFailure(raw: object, outcome: Record<string, unknown>): ExecutionFailure {
	return v.validate(failureOutcomePipe, raw).valid && isFailureDetails(outcome.error)
		? (raw as ExecutionFailure)
		: unsupportedOutcome()
}

function processWait<ContinuationPipe extends ContractPipe | undefined>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
): Wait<PipeOutput<ContinuationPipe & ContractPipe>> | ExecutionFailure {
	if (
		!compiledContinuation ||
		!v.validate(waitOutcomePipe, raw).valid ||
		!('duration' in outcome) ||
		!('continuation' in outcome)
	)
		return unsupportedOutcome()
	const parsed = compiledContinuation(outcome.continuation)
	if (parsed instanceof PipeError) return validationFailure('continuation')
	return { status: 'wait', duration: outcome.duration as number, continuation: parsed }
}

function processCallChildren<ContinuationPipe extends ContractPipe | undefined>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
	compiledChildren: ReturnType<typeof compileChildRequests>,
): CallChildren<PipeOutput<ContinuationPipe & ContractPipe>> | ExecutionFailure {
	if (
		!compiledContinuation ||
		!v.validate(callChildrenOutcomePipe, raw).valid ||
		!('children' in outcome) ||
		!('continuation' in outcome)
	)
		return unsupportedOutcome()
	const parsed = compiledContinuation(outcome.continuation)
	if (parsed instanceof PipeError) return validationFailure('continuation')
	const children = compiledChildren(outcome.children)
	if (children instanceof PipeError) return unsupportedOutcome()
	return { status: 'callChildren', children, continuation: parsed }
}

function isFailureDetails(value: unknown): value is FailureDetails {
	if (typeof value !== 'object' || value === null || !('code' in value)) return false
	switch (value.code) {
		case 'validation':
			return v.validate(validationFailureDetailsPipe, value).valid
		case 'execution':
			return (
				v.validate(executionFailureDetailsPipe, value).valid &&
				typeof (value as Record<string, unknown>).message === 'string'
			)
		default:
			return false
	}
}

function isPipe(value: unknown): value is ContractPipe {
	try {
		return (
			typeof value === 'object' &&
			value !== null &&
			'pipe' in value &&
			typeof value.pipe === 'function' &&
			'compile' in value &&
			typeof value.compile === 'function'
		)
	} catch {
		return false
	}
}

function readDefinitionField(definition: object, key: string, message: string): unknown {
	try {
		return Reflect.get(definition, key)
	} catch {
		throw new TypeError(message)
	}
}

function readOptionalDefinitionField(
	definition: object,
	key: string,
	message: string,
): { present: true; value: unknown } | { present: false } {
	try {
		return Reflect.has(definition, key)
			? { present: true, value: Reflect.get(definition, key) }
			: { present: false }
	} catch {
		throw new TypeError(message)
	}
}

export type { JSONValue }
