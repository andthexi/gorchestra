import type { Schema, SchemaValue, ValidationPathError } from '@gorchestra/schema-language'
import { PipeError, v } from 'valleyed'

import { childRequestsPipe, nodeReferencePipe, pinnedNodeReferencePipe, strictObjectPipe } from '../protocol/shared.js'
import type {
	ChildOutcome,
	ChildOutcomeError,
	ExecutionContext,
	ExecutionFailure,
	HostExecutionContext,
	NodeDefinition,
	OutcomeContract,
	PreparedNodeInput,
	RawNodeOutcome,
	ReceivingError,
	Result,
	SettledNodeOutcome,
	TerminalNodeOutcome,
} from './types.js'

export type {
	ChildOutcome,
	ChildOutcomeError,
	ExecutionContext,
	ExecutionFailure,
	FailureDetails,
	HostExecutionContext,
	NodeOutcome,
	NodeValidationFailure,
	OutcomeContract,
	Pause,
	PreparedNodeInput,
	RawNodeOutcome,
	ReceivingError,
	SettledNodeOutcome,
	TerminalNodeOutcome,
	ValidationPathError,
} from './types.js'

const unknownValuePipe = v.any<unknown>()
const successOutcome = v.compile(strictObjectPipe({ status: v.eq('success'), value: v.optional(unknownValuePipe) }), {
	allErrors: true,
})
const domainErrorOutcome = v.compile(strictObjectPipe({ status: v.eq('error'), error: v.optional(unknownValuePipe) }), {
	allErrors: true,
})
const failureOutcome = v.compile(strictObjectPipe({ status: v.eq('failure'), error: unknownValuePipe }), {
	allErrors: true,
})
const pauseOutcome = v.compile(
	strictObjectPipe({ status: v.eq('pause'), continuation: v.optional(unknownValuePipe), pause: unknownValuePipe }),
	{ allErrors: true },
)
const pauseVariant = v.compile(
	v.discriminate((pause) => pause?.type, {
		wait: strictObjectPipe({ type: v.eq('wait') }),
		schedule: strictObjectPipe({ type: v.eq('schedule'), duration: v.number().pipe(v.gt(0), v.lt(Infinity)) }),
		call: strictObjectPipe({ type: v.eq('call'), children: unknownValuePipe }),
	}),
	{ allErrors: true },
)
const childRequests = v.compile(childRequestsPipe, { allErrors: true })
const failureDetails = v.compile(
	v.discriminate((error) => error?.code, {
		validation: strictObjectPipe({
			code: v.eq('validation'),
			boundary: v.in(['input', 'output', 'error', 'continuation']),
			errors: v.array(
				strictObjectPipe({ path: v.array(v.or([v.string(), v.number()])), messages: v.array(v.string()) }),
			),
		}),
		execution: strictObjectPipe({ code: v.eq('execution'), phase: v.in(['prepare', 'execute', 'settle']) }),
		'child-duplicate': strictObjectPipe({ code: v.eq('child-duplicate'), keys: v.array(v.string()) }),
		'child-resolution': strictObjectPipe({
			code: v.eq('child-resolution'),
			failures: v.array(
				strictObjectPipe({
					key: v.string(),
					node: v.or([nodeReferencePipe, pinnedNodeReferencePipe]),
					cause: unknownValuePipe,
				}),
			),
		}),
		resolution: strictObjectPipe({
			code: v.eq('resolution'),
			node: pinnedNodeReferencePipe,
			cause: unknownValuePipe,
		}),
		interrupted: strictObjectPipe({ code: v.eq('interrupted') }),
	}),
	{ allErrors: true },
)

function executionFailure(phase: 'prepare' | 'execute' | 'settle'): ExecutionFailure {
	return { status: 'failure', error: { code: 'execution', phase } }
}

function validationFailure(
	boundary: 'input' | 'output' | 'error' | 'continuation',
	errors: readonly ValidationPathError[],
): ExecutionFailure {
	return { status: 'failure', error: { code: 'validation', boundary, errors } }
}

function admitOutcome(raw: unknown): Record<string, unknown> | undefined {
	if (typeof raw !== 'object' || raw === null || !Object.hasOwn(raw, 'status')) return undefined
	const outcome = raw as Record<string, unknown>
	switch (outcome.status) {
		case 'success':
			return successOutcome(raw) instanceof PipeError ? undefined : outcome
		case 'error':
			return domainErrorOutcome(raw) instanceof PipeError ? undefined : outcome
		case 'failure':
			return !(failureOutcome(raw) instanceof PipeError) &&
				Object.hasOwn(outcome, 'error') &&
				!(failureDetails(outcome.error) instanceof PipeError)
				? outcome
				: undefined
		case 'pause':
			return !(pauseOutcome(raw) instanceof PipeError) && Object.hasOwn(outcome, 'pause') ? outcome : undefined
		default:
			return undefined
	}
}

function validatePause(value: unknown): boolean {
	const pause = pauseVariant(value)
	if (pause instanceof PipeError) return false
	switch (pause.type) {
		case 'wait':
		case 'schedule':
			return true
		case 'call':
			return !(childRequests(pause.children) instanceof PipeError)
		default:
			throw new Error('Invalid pause variant')
	}
}

async function validateField(
	schema: Schema | undefined,
	outcome: Record<string, unknown>,
	field: 'value' | 'error' | 'continuation',
): Promise<Result<unknown, readonly ValidationPathError[]>> {
	let label: string
	switch (field) {
		case 'value':
			label = 'Output'
			break
		case 'error':
			label = 'Error'
			break
		case 'continuation':
			label = 'Continuation'
			break
		default:
			throw new Error('Invalid payload field')
	}
	const supplied = Object.hasOwn(outcome, field)
	if (schema === undefined) {
		if (!supplied || outcome[field] === undefined) return { ok: true, value: undefined }
		return { ok: false, error: [{ path: [], messages: [`${label} payload is not allowed`] }] }
	}
	if (!supplied) return { ok: false, error: [{ path: [], messages: [`Missing ${label.toLowerCase()} payload`] }] }
	const result = await schema.validateAsync(outcome[field])
	return result.valid ? { ok: true, value: result.value } : { ok: false, error: result.error.errors }
}

function projectPayload(
	outcome: Record<string, unknown>,
	schema: Schema | undefined,
	field: 'value' | 'error' | 'continuation',
	value: unknown,
): Record<string, unknown> {
	return schema === undefined ? outcome : { ...outcome, [field]: value }
}

async function receive<Output extends Schema | undefined, Error extends Schema | undefined>(
	contract: OutcomeContract<Output, Error>,
	result: Result<ChildOutcome, ChildOutcomeError>,
): Promise<Result<{ status: 'pending' } | TerminalNodeOutcome<Output, Error>, ChildOutcomeError | ReceivingError>> {
	if (!result.ok) return result
	const outcome = result.value
	switch (outcome.status) {
		case 'pending':
		case 'failure':
			return result as Result<{ status: 'pending' } | TerminalNodeOutcome<Output, Error>, ChildOutcomeError>
		case 'success': {
			const validated = await validateField(contract.output, outcome, 'value')
			if (!validated.ok)
				return { ok: false, error: { type: 'validation', boundary: 'output', errors: validated.error } }
			if (contract.output === undefined)
				return result as Result<TerminalNodeOutcome<Output, Error>, ChildOutcomeError>
			return { ok: true, value: { ...outcome, value: validated.value } } as Result<
				TerminalNodeOutcome<Output, Error>,
				ChildOutcomeError
			>
		}
		case 'error': {
			const validated = await validateField(contract.error, outcome, 'error')
			if (!validated.ok)
				return { ok: false, error: { type: 'validation', boundary: 'error', errors: validated.error } }
			if (contract.error === undefined)
				return result as Result<TerminalNodeOutcome<Output, Error>, ChildOutcomeError>
			return { ok: true, value: { ...outcome, error: validated.value } } as Result<
				TerminalNodeOutcome<Output, Error>,
				ChildOutcomeError
			>
		}
		default:
			throw new Error('Invalid canonical child outcome')
	}
}

export class Node<
	Input extends Schema | undefined = Schema | undefined,
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> {
	readonly #input: Input
	readonly #output: Output
	readonly #error: Error
	readonly #continuation: Continuation
	readonly #run: (context: never) => unknown

	protected constructor(
		definition: Omit<NodeDefinition<Output, Input, Error, Continuation>, 'run'> & {
			run(
				this: void,
				context: ExecutionContext<Input extends Schema ? SchemaValue<Input> : undefined, Continuation>,
			): RawNodeOutcome<Output, Error, Continuation> | Promise<RawNodeOutcome<Output, Error, Continuation>>
		},
	) {
		this.#input = definition.input as Input
		this.#output = definition.output as Output
		this.#error = definition.error as Error
		this.#continuation = definition.continuation as Continuation
		this.#run = definition.run
	}

	static from<
		Output extends Schema | undefined = undefined,
		Input extends Schema | undefined = undefined,
		Error extends Schema | undefined = undefined,
		Continuation extends Schema | undefined = undefined,
	>(definition: NodeDefinition<Output, Input, Error, Continuation>): Node<Input, Output, Error, Continuation> {
		return new Node<Input, Output, Error, Continuation>(definition)
	}

	get input(): Input {
		return this.#input
	}
	get output(): Output {
		return this.#output
	}
	get error(): Error {
		return this.#error
	}
	get continuation(): Continuation {
		return this.#continuation
	}

	prepare: {
		prepare(
			...args: Input extends Schema ? [input: unknown] : [input?: undefined]
		): Promise<PreparedNodeInput<Input>>
	}['prepare'] = async (...args: unknown[]): Promise<PreparedNodeInput<Input>> => {
		try {
			if (args.length > 1)
				return {
					status: 'failure',
					error: {
						code: 'validation',
						boundary: 'input',
						errors: [{ path: [], messages: ['Too many input arguments'] }],
					},
				}
			if (this.#input === undefined) {
				if (args.length === 0) return { status: 'success' } as PreparedNodeInput<Input>
				if (args[0] !== undefined)
					return {
						status: 'failure',
						error: {
							code: 'validation',
							boundary: 'input',
							errors: [{ path: [], messages: ['Input payload is not allowed'] }],
						},
					}
				return { status: 'success', input: undefined } as PreparedNodeInput<Input>
			}
			if (args.length === 0)
				return {
					status: 'failure',
					error: {
						code: 'validation',
						boundary: 'input',
						errors: [{ path: [], messages: ['Missing input payload'] }],
					},
				}
			const result = await this.#input.validateAsync(args[0])
			if (!result.valid)
				return {
					status: 'failure',
					error: { code: 'validation', boundary: 'input', errors: result.error.errors },
				}
			return { status: 'success', input: result.value } as PreparedNodeInput<Input>
		} catch {
			return executionFailure('prepare')
		}
	}

	execute: {
		execute(
			context: HostExecutionContext<Input extends Schema ? SchemaValue<Input> : undefined, Continuation>,
		): Promise<RawNodeOutcome<Output, Error, Continuation>>
	}['execute'] = async (context) => {
		try {
			const execution: ExecutionContext<Input extends Schema ? SchemaValue<Input> : undefined, Continuation> = {
				getInput: () => context.getInput(),
				getTurn: () => context.getTurn(),
				getChildOutcome: async (contract, key) => receive(contract, await context.getChildOutcome(key)),
			}
			const authored: unknown = await Reflect.apply(this.#run, undefined, [execution])
			if (typeof authored !== 'object' || authored === null || !('status' in authored))
				return executionFailure('execute')
			switch (authored.status) {
				case 'success':
				case 'error':
				case 'failure':
				case 'pause':
					return authored as RawNodeOutcome<Output, Error, Continuation>
				default:
					return executionFailure('execute')
			}
		} catch {
			return executionFailure('execute')
		}
	}

	settle = async (raw: unknown): Promise<SettledNodeOutcome<Output, Error, Continuation>> => {
		try {
			const outputSchema = this.#output
			const errorSchema = this.#error
			const continuationSchema = this.#continuation
			const outcome = admitOutcome(raw)
			if (outcome === undefined) return executionFailure('settle')
			switch (outcome.status) {
				case 'success': {
					const result = await validateField(outputSchema, outcome, 'value')
					if (!result.ok) return validationFailure('output', result.error)
					return projectPayload(outcome, outputSchema, 'value', result.value) as SettledNodeOutcome<
						Output,
						Error,
						Continuation
					>
				}
				case 'error': {
					const result = await validateField(errorSchema, outcome, 'error')
					if (!result.ok) return validationFailure('error', result.error)
					return projectPayload(outcome, errorSchema, 'error', result.value) as SettledNodeOutcome<
						Output,
						Error,
						Continuation
					>
				}
				case 'failure':
					return raw as ExecutionFailure
				case 'pause': {
					const result = await validateField(continuationSchema, outcome, 'continuation')
					if (!result.ok) return validationFailure('continuation', result.error)
					if (!validatePause(outcome.pause)) return executionFailure('settle')
					return projectPayload(
						outcome,
						continuationSchema,
						'continuation',
						result.value,
					) as SettledNodeOutcome<Output, Error, Continuation>
				}
				default:
					return executionFailure('settle')
			}
		} catch {
			return executionFailure('settle')
		}
	}
}
