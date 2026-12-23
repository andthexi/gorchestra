import type { Result } from '@gorchestra/core'
import { PipeError, v, type Pipe, type PipeCompiledFn, type PipeInput, type PipeOutput } from 'valleyed'

import {
	childRequestsPipe,
	nodeReferencePipe,
	pinnedNodeReferencePipe,
	strictObjectPipe,
	type ChildRequest,
	type JSONCompatible,
	type NodeReference,
	type PinnedNodeReference,
} from '../protocol'
import type { ResolutionError } from '../resolver'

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
	| {
			code: 'validation'
			boundary: 'input' | 'output' | 'error' | 'continuation'
			issues: { path?: string; message: string }[]
	  }
	| { code: 'execution'; phase: 'prepare' | 'execute' | 'settle' }
	| { code: 'child-duplicate'; keys: string[] }
	| { code: 'child-resolution'; failures: { key: string; node: NodeReference; cause: ResolutionError }[] }
	| { code: 'resolution'; node: PinnedNodeReference; cause: ResolutionError }
	| { code: 'interrupted' }

export type Success<Value> = { status: 'success'; value: Value }
export type DomainError<Value> = { status: 'error'; error: Value }
export type ExecutionFailure = { status: 'failure'; error: FailureDetails }
export type Pause<Continuation> = {
	status: 'pause'
	continuation: Continuation
	pause:
		| { type: 'wait' }
		| { type: 'schedule'; duration: number }
		| { type: 'call'; children: Record<string, ChildRequest> }
}
export type ChildOutcome =
	{ status: 'pending' } | TerminalNodeOutcome<Pipe<unknown, unknown>, Pipe<unknown, unknown> | undefined>
export type ChildOutcomeError =
	| { type: 'storage' }
	| { type: 'claim-lost' }
	| { type: 'not-found'; target: { type: 'child'; parent: string; key: string } }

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
export type SettledNodeOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
> =
	| Success<PipeOutput<OutputPipe>>
	| (ErrorPipe extends ContractPipe ? DomainError<PipeOutput<ErrorPipe>> : never)
	| ExecutionFailure
	| (ContinuationPipe extends ContractPipe ? Pause<PipeOutput<ContinuationPipe>> : never)
export type TerminalNodeOutcome<OutputPipe extends ContractPipe, ErrorPipe extends ContractPipe | undefined> = Extract<
	SettledNodeOutcome<OutputPipe, ErrorPipe, undefined>,
	{ status: 'success' | 'error' | 'failure' }
>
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

export interface SettlementContext {
	getOutput(): unknown
}

export interface ExecutionContext<Input, ContinuationPipe extends ContractPipe | undefined = undefined> {
	getInput(): Input
	getTurn(): ContinuationPipe extends ContractPipe
		? { type: 'start' } | { type: 'resume'; continuation: PipeOutput<ContinuationPipe> }
		: { type: 'start' }
	getChildOutcome(key: string): Promise<Result<ChildOutcome, ChildOutcomeError>>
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
					error: validationFailureDetails('input', parsed),
				} as PreparedNodeInput<InputPipe>
			return { status: 'success', input: parsed } as PreparedNodeInput<InputPipe>
		} catch {
			return {
				status: 'failure',
				error: executionFailure('prepare'),
			} as PreparedNodeInput<InputPipe>
		}
	}

	execute = async (
		context: ExecutionContext<InputPipe extends ContractPipe ? PipeOutput<InputPipe> : undefined, ContinuationPipe>,
	): Promise<RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>> => {
		try {
			const runDefinition = this.runDefinition
			const authored = await runDefinition(context)
			if (typeof authored !== 'object' || authored === null) return unsupportedOutcome('execute')
			switch (authored.status) {
				case 'success':
				case 'error':
				case 'failure':
				case 'pause':
					return authored
				default:
					return unsupportedOutcome('execute')
			}
		} catch {
			return { status: 'failure', error: executionFailure('execute') }
		}
	}

	settle = (context: SettlementContext): SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> => {
		try {
			return settleOutcome(
				context.getOutput(),
				this.compiledOutput,
				this.compiledError,
				this.compiledContinuation,
			)
		} catch {
			return { status: 'failure', error: executionFailure('settle') }
		}
	}
}

const unknownValuePipe = v.any<unknown>()

const successOutcomePipe = strictObjectPipe({ status: v.eq('success'), value: unknownValuePipe })
const domainErrorOutcomePipe = strictObjectPipe({ status: v.eq('error'), error: unknownValuePipe })
const failureOutcomePipe = strictObjectPipe({ status: v.eq('failure'), error: unknownValuePipe })
const waitPausePipe = strictObjectPipe({ type: v.eq('wait') })
const schedulePausePipe = strictObjectPipe({
	type: v.eq('schedule'),
	duration: v.number().pipe(v.gt(0), v.lt(Infinity)),
})
const callPausePipe = strictObjectPipe({ type: v.eq('call'), children: unknownValuePipe })
const pauseVariantPipe = v.or([waitPausePipe, schedulePausePipe, callPausePipe])
const pauseOutcomePipe = strictObjectPipe({
	status: v.eq('pause'),
	continuation: unknownValuePipe,
	pause: unknownValuePipe,
})
const validationFailureDetailsPipe = strictObjectPipe({
	code: v.eq('validation'),
	boundary: v.in(['input', 'output', 'error', 'continuation']),
	issues: v.array(
		strictObjectPipe({
			path: v.optional(v.string()),
			message: v.string(),
		}),
	),
})
const executionFailureDetailsPipe = strictObjectPipe({
	code: v.eq('execution'),
	phase: v.in(['prepare', 'execute', 'settle']),
})
const childDuplicateFailureDetailsPipe = strictObjectPipe({ code: v.eq('child-duplicate'), keys: v.array(v.string()) })
const resolutionErrorPipe = v.or([
	strictObjectPipe({
		code: v.eq('validation'),
		messages: v.array(strictObjectPipe({ path: v.optional(v.string()), message: v.string() })),
	}),
	strictObjectPipe({ code: v.eq('not-found'), target: v.in(['source', 'package', 'node']) }),
	strictObjectPipe({ code: v.eq('acquisition'), message: v.string() }),
])
const childResolutionFailureDetailsPipe = strictObjectPipe({
	code: v.eq('child-resolution'),
	failures: v.array(
		strictObjectPipe({
			key: v.string(),
			node: nodeReferencePipe,
			cause: resolutionErrorPipe,
		}),
	),
})
const resolutionFailureDetailsPipe = strictObjectPipe({
	code: v.eq('resolution'),
	node: pinnedNodeReferencePipe,
	cause: resolutionErrorPipe,
})
const interruptedFailureDetailsPipe = strictObjectPipe({ code: v.eq('interrupted') })

function unsupportedOutcome(phase: 'execute' | 'settle' = 'settle'): ExecutionFailure {
	return { status: 'failure', error: executionFailure(phase) }
}

function executionFailure(phase: 'prepare' | 'execute' | 'settle') {
	return { code: 'execution', phase } as const
}

function validationFailureDetails(
	boundary: 'input' | 'output' | 'error' | 'continuation',
	error: PipeError,
): FailureDetails {
	return {
		code: 'validation',
		boundary,
		issues: error.messages.map(({ path, message }) => (path === undefined ? { message } : { path, message })),
	}
}

function validationFailure(
	boundary: 'input' | 'output' | 'error' | 'continuation',
	error: PipeError,
): ExecutionFailure {
	return { status: 'failure', error: validationFailureDetails(boundary, error) }
}

function settleOutcome<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	raw: unknown,
	compiledOutput: PipeCompiledFn<OutputPipe>,
	compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
): SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	if (typeof raw !== 'object' || raw === null || !('status' in raw)) return unsupportedOutcome()
	const outcome = raw as Record<string, unknown>
	switch (outcome.status) {
		case 'success': {
			if (!v.validate(successOutcomePipe, raw).valid || !('value' in outcome)) return unsupportedOutcome()
			const parsed = compiledOutput(outcome.value)
			if (parsed instanceof PipeError) return validationFailure('output', parsed)
			return { status: 'success', value: parsed }
		}
		case 'error':
			return settleDomainError(raw, outcome, compiledError) as SettledNodeOutcome<
				OutputPipe,
				ErrorPipe,
				ContinuationPipe
			>
		case 'failure':
			return settleFailure(raw, outcome)
		case 'pause':
			return settlePause(raw, outcome, compiledContinuation)

		default:
			return unsupportedOutcome()
	}
}

function settlePause<
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined,
	ContinuationPipe extends ContractPipe | undefined,
>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined,
): SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> {
	if (!compiledContinuation || !v.validate(pauseOutcomePipe, raw).valid) return unsupportedOutcome()
	if (!('continuation' in outcome) || !('pause' in outcome)) return unsupportedOutcome()
	const parsed = compiledContinuation(outcome.continuation)
	if (parsed instanceof PipeError) return validationFailure('continuation', parsed)
	if (typeof outcome.pause !== 'object' || outcome.pause === null) return unsupportedOutcome()
	const validatedPause = v.validate(pauseVariantPipe, outcome.pause)
	if (!validatedPause.valid) return unsupportedOutcome()
	switch (validatedPause.value.type) {
		case 'wait':
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'wait' },
			} as SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		case 'schedule':
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'schedule', duration: validatedPause.value.duration },
			} as SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		case 'call': {
			const children = v.validate(childRequestsPipe, validatedPause.value.children)
			if (!children.valid) return unsupportedOutcome()
			return {
				status: 'pause',
				continuation: parsed,
				pause: { type: 'call', children: children.value },
			} as SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>
		}
		default:
			return unsupportedOutcome()
	}
}

function settleDomainError<ErrorPipe extends ContractPipe | undefined>(
	raw: object,
	outcome: Record<string, unknown>,
	compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined,
): DomainError<PipeOutput<ErrorPipe & ContractPipe>> | ExecutionFailure {
	if (!compiledError || !v.validate(domainErrorOutcomePipe, raw).valid || !('error' in outcome))
		return unsupportedOutcome()
	const parsed = compiledError(outcome.error)
	if (parsed instanceof PipeError) return validationFailure('error', parsed)
	return { status: 'error', error: parsed }
}

function settleFailure(raw: object, outcome: Record<string, unknown>): ExecutionFailure {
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
			return v.validate(executionFailureDetailsPipe, value).valid
		case 'child-duplicate':
			return v.validate(childDuplicateFailureDetailsPipe, value).valid
		case 'child-resolution':
			return v.validate(childResolutionFailureDetailsPipe, value).valid
		case 'resolution':
			return v.validate(resolutionFailureDetailsPipe, value).valid
		case 'interrupted':
			return v.validate(interruptedFailureDetailsPipe, value).valid
		default:
			return false
	}
}
