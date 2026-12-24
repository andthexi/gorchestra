import { type Infer } from '@gorchestra/schema'

import { executionFailure, settleOutcome, unsupportedOutcome } from './outcomes.js'
import type {
	ContractSchema,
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
	ContractSchema,
	ExecutionContext,
	ExecutionFailure,
	FailureDetails,
	NodeOutcome,
	NodeValidationFailure,
	Pause,
	PreparedNodeInput,
	PreparationContext,
	RawNodeOutcome,
	SettledNodeOutcome,
	SettlementContext,
	TerminalNodeOutcome,
	ValidationError,
} from './types.js'

export class Node<
	Input extends ContractSchema | undefined,
	Output extends ContractSchema,
	Error extends ContractSchema | undefined = undefined,
	Continuation extends ContractSchema | undefined = undefined,
> {
	#outputSchema: Output
	#errorSchema: Error | undefined
	#continuationSchema: Continuation | undefined
	#inputSchema: Input | undefined
	#runDefinition: (
		context: ExecutionContext<Input extends ContractSchema ? Infer<Input> : undefined, Continuation>,
	) => RawNodeOutcome<Output, Error, Continuation> | Promise<RawNodeOutcome<Output, Error, Continuation>>

	private constructor(definition: NodeDefinition<Output, Input, Error, Continuation>) {
		this.#runDefinition = definition.run
		this.#outputSchema = definition.output
		this.#errorSchema = definition.error
		this.#continuationSchema = definition.continuation
		this.#inputSchema = definition.input
	}

	static from<
		Output extends ContractSchema,
		Input extends ContractSchema | undefined = undefined,
		Error extends ContractSchema | undefined = undefined,
		Continuation extends ContractSchema | undefined = undefined,
	>(definition: NodeDefinition<Output, Input, Error, Continuation>): Node<Input, Output, Error, Continuation> {
		return new Node<Input, Output, Error, Continuation>(definition)
	}

	prepare = (context: PreparationContext): PreparedNodeInput<Input> => {
		if (this.#inputSchema === undefined) return { status: 'success' } as PreparedNodeInput<Input>
		try {
			const result = this.#inputSchema.validate(context.getInput())
			if (!result.valid)
				return {
					status: 'failure',
					error: { code: 'validation', boundary: 'input', errors: result.errors },
				} as PreparedNodeInput<Input>
			return { status: 'success', input: result.value } as PreparedNodeInput<Input>
		} catch {
			return executionFailure('prepare') as PreparedNodeInput<Input>
		}
	}

	execute = async (
		context: ExecutionContext<Input extends ContractSchema ? Infer<Input> : undefined, Continuation>,
	): Promise<RawNodeOutcome<Output, Error, Continuation>> => {
		try {
			const run = this.#runDefinition
			const authored = await run(context)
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
			return executionFailure('execute')
		}
	}

	settle = (context: SettlementContext): SettledNodeOutcome<Output, Error, Continuation> => {
		try {
			return settleOutcome(context.getOutput(), this.#outputSchema, this.#errorSchema, this.#continuationSchema)
		} catch {
			return executionFailure('settle')
		}
	}
}

export type AnyNode = Node<
	ContractSchema | undefined,
	ContractSchema,
	ContractSchema | undefined,
	ContractSchema | undefined
>
