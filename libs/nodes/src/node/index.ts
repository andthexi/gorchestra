import { v, type Pipe, type PipeCompiledFn, type PipeInput, type PipeOutput } from 'valleyed'

import type { JSONCompatible } from '../protocol/index.js'
import { executeNode, prepareNodeInput, settleNode } from './phases.js'
import type {
	ContractPipe,
	ExecutionContext,
	NodeDefinition,
	PreparedNodeInput,
	PreparationContext,
	RawNodeOutcome,
	SettledNodeOutcome,
	SettlementContext,
} from './types.js'

export type {
	ChildOutcome,
	ChildOutcomeError,
	ChildRequest,
	ContractPipe,
	ExecutionContext,
	ExecutionFailure,
	FailureDetails,
	NodeOutcome,
	Pause,
	PreparedNodeInput,
	PreparationContext,
	RawNodeOutcome,
	SettledNodeOutcome,
	SettlementContext,
	TerminalNodeOutcome,
} from './types.js'

export class Node<
	InputPipe extends ContractPipe | undefined,
	OutputPipe extends ContractPipe,
	ErrorPipe extends ContractPipe | undefined = undefined,
	ContinuationPipe extends ContractPipe | undefined = undefined,
> {
	#compiledOutput: PipeCompiledFn<OutputPipe>
	#compiledError: PipeCompiledFn<ErrorPipe & ContractPipe> | undefined
	#compiledContinuation: PipeCompiledFn<ContinuationPipe & ContractPipe> | undefined
	#compiledInput: PipeCompiledFn<InputPipe & ContractPipe> | undefined
	#runDefinition: NodeDefinition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>['run']

	private constructor(definition: NodeDefinition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>) {
		const constructorDefinition = definition as unknown as {
			output: OutputPipe
			error?: ErrorPipe
			continuation?: ContinuationPipe
			input?: InputPipe
			run: NodeDefinition<OutputPipe, InputPipe, ErrorPipe, ContinuationPipe>['run']
		}
		this.#runDefinition = constructorDefinition.run
		this.#compiledOutput = v.compile(constructorDefinition.output)
		this.#compiledError =
			constructorDefinition.error === undefined ? undefined : v.compile(constructorDefinition.error)
		this.#compiledContinuation =
			constructorDefinition.continuation === undefined ? undefined : v.compile(constructorDefinition.continuation)
		this.#compiledInput =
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
		return new Node<InputPipe, OutputPipe, ErrorPipe, ContinuationPipe>(definition)
	}

	prepare = (context: PreparationContext): PreparedNodeInput<InputPipe> =>
		prepareNodeInput(this.#compiledInput, context)

	execute = (
		context: ExecutionContext<InputPipe extends ContractPipe ? PipeOutput<InputPipe> : undefined, ContinuationPipe>,
	): Promise<RawNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe>> => executeNode(this.#runDefinition, context)

	settle = (context: SettlementContext): SettledNodeOutcome<OutputPipe, ErrorPipe, ContinuationPipe> =>
		settleNode(context, this.#compiledOutput, this.#compiledError, this.#compiledContinuation)
}
