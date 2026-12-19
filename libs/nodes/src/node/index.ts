import { PipeError, v, type Pipe, type PipeCompiledFn, type PipeInput, type PipeOutput } from 'valleyed'

import {
	childRequestsPipe,
	strictObjectPipe,
	type ChildRequest,
	type JSONCompatible,
	type JSONValue,
} from '../protocol'

export type { ChildRequest } from '../protocol'

export type ContractPipe = Pipe<unknown, unknown>
type EmptyPipe = Pipe<never, never>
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
export type Pause<Continuation> = {
	status: 'pause'
	continuation: Continuation
	pause: { type: 'wait'; duration: number } | { type: 'call'; children: Record<string, ChildRequest> }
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
	| (ContinuationPipe extends ContractPipe ? Pause<PipeInput<ContinuationPipe>> : never)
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
	| (ContinuationPipe extends ContractPipe ? Pause<PipeOutput<ContinuationPipe>> : never)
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
	private readonly compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined
	private readonly compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined
	private readonly compiledInput: PipeCompiledFn<InputPipe & ContractPipe> | undefined
	private readonly runDefinition: Definition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>['run']

	private constructor(
		token: typeof nodeConstructionToken,
		definition: Definition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>,
	) {
		if (token !== nodeConstructionToken) throw new TypeError('Invalid Node construction')
		const constructorDefinition = definition as unknown as {
			output: OutputPipe
			error?: ErrorPipe
			continuation?: ContinuationPipe
			input?: InputPipe
			run: Definition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>['run']
		}
		this.runDefinition = constructorDefinition.run
		this.compiledOutput = v.compile(constructorDefinition.output)
		this.compiledError =
			constructorDefinition.error === undefined ? undefined : v.compile(constructorDefinition.error)
		this.compiledContinuation =
			constructorDefinition.continuation === undefined ? undefined : v.compile(constructorDefinition.continuation)
		this.compiledInput =
			constructorDefinition.input === undefined ? undefined : v.compile(constructorDefinition.input)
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
		return new Node<InputPipe, OutputPipe, ErrorPipe, ContinuationPipe>(nodeConstructionToken, definition)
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
			const runDefinition = this.runDefinition
			const authored = await runDefinition(context)
			if (typeof authored !== 'object' || authored === null) return unsupportedOutcome()
			switch (authored.status) {
				case 'success':
				case 'error':
				case 'failure':
				case 'pause':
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
			)
		} catch {
			return { status: 'failure', error: { code: 'execution', message: 'Node processing failed' } }
		}
	}
}

const unknownValuePipe = v.any<unknown>()

const successOutcomePipe = strictObjectPipe({ status: v.eq('success'), value: unknownValuePipe })
const domainErrorOutcomePipe = strictObjectPipe({ status: v.eq('error'), error: unknownValuePipe })
const failureOutcomePipe = strictObjectPipe({ status: v.eq('failure'), error: unknownValuePipe })
const waitPausePipe = strictObjectPipe({ type: v.eq('wait'), duration: v.number().pipe(v.gt(0), v.lt(Infinity)) })
const callPausePipe = strictObjectPipe({ type: v.eq('call'), children: unknownValuePipe })
const pauseVariantPipe = v.or([waitPausePipe, callPausePipe])
const pauseOutcomePipe = strictObjectPipe({
	status: v.eq('pause'),
	continuation: unknownValuePipe,
	pause: unknownValuePipe,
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
): ProcessedNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	if (typeof raw !== 'object' || raw === null || !('status' in raw)) return unsupportedOutcome()
	const outcome = raw as Record<string, unknown>
	switch (outcome.status) {
		case 'success': {
			if (!v.validate(successOutcomePipe, raw).valid || !('value' in outcome)) return unsupportedOutcome()
			const parsed = compiledOutput(outcome.value)
			return parsed instanceof PipeError ? validationFailure('output') : { status: 'success', value: parsed }
		}
		case 'error':
			return processDomainError(raw, outcome, compiledError) as ProcessedNodeOutcome<
				OutputPipe,
				ErrorPipe,
				ContinuationPipe
			>
		case 'failure':
			return processFailure(raw, outcome)
		case 'pause':
			return processPause(raw, outcome, compiledContinuation)

		default:
			return unsupportedOutcome()
	}
}

function processPause<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
): ProcessedNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	if (!compiledContinuation || !v.validate(pauseOutcomePipe, raw).valid) return unsupportedOutcome()
	if (!('continuation' in outcome) || !('pause' in outcome)) return unsupportedOutcome()
	const parsed = compiledContinuation(outcome.continuation)
	if (parsed instanceof PipeError) return validationFailure('continuation')
	if (typeof outcome.pause !== 'object' || outcome.pause === null) return unsupportedOutcome()
	const validatedPause = v.validate(pauseVariantPipe, outcome.pause)
	if (!validatedPause.valid) return unsupportedOutcome()
	switch (validatedPause.value.type) {
		case 'wait':
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'wait', duration: validatedPause.value.duration },
			} as ProcessedNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		case 'call': {
			const children = v.validate(childRequestsPipe, validatedPause.value.children)
			if (!children.valid) return unsupportedOutcome()
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'call', children: children.value },
			} as ProcessedNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		}
		default:
			return unsupportedOutcome()
	}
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

export type { JSONValue }
