import type { Infer, Schema } from '@gorchestra/schema'
import { v } from 'valleyed'

import type { ChildRequest, JSONCompatible, JSONValue } from '../protocol/index.js'
import { childRequestsPipe, strictObjectPipe } from '../protocol/shared.js'

export type ContractSchema = Schema<unknown, unknown>
type ValidatedSchema<SchemaType extends ContractSchema> =
	JSONCompatible<Infer<SchemaType>> extends true ? SchemaType : never

type SchemaGate<Key extends string, SchemaType extends ContractSchema | undefined> = SchemaType extends ContractSchema
	? { [Field in Key]: ValidatedSchema<SchemaType> }
	: { [Field in Key]?: never }

export type ValidationError = { path: (string | number)[]; messages: string[] }
export type NodeValidationFailure = {
	code: 'validation'
	boundary: 'input' | 'output' | 'error' | 'continuation'
	errors: ValidationError[]
}
export type FailureDetails = NodeValidationFailure | { code: 'execution'; message: string }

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
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> =
	| Success<Infer<Output>>
	| (Error extends ContractSchema ? DomainError<Infer<Error>> : never)
	| ExecutionFailure
	| (Continuation extends ContractSchema ? Pause<Infer<Continuation>> : never)
export type RawNodeOutcome<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> = NodeOutcome<Output, Error, Continuation>
export type ProcessedNodeOutcome<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> = NodeOutcome<Output, Error, Continuation>
export type PreparedNodeInput<Input extends ContractSchema | undefined> = Input extends ContractSchema
	? { status: 'success'; input: Infer<Input> } | { status: 'failure'; error: FailureDetails }
	: { status: 'success' }
type Definition<
	Output extends ContractSchema,
	Input extends ContractSchema | undefined,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
> = {
	output: ValidatedSchema<Output>
	run: (
		context: ExecutionContext<Input extends ContractSchema ? Infer<Input> : undefined, Continuation>,
	) => RawNodeOutcome<Output, Error, Continuation> | Promise<RawNodeOutcome<Output, Error, Continuation>>
} & SchemaGate<'input', Input> &
	SchemaGate<'error', Error> &
	SchemaGate<'continuation', Continuation>

export interface PreparationContext {
	getInput(): unknown
}

export interface ProcessingContext {
	getOutput(): unknown
}

export interface ExecutionContext<Input, Continuation extends ContractSchema | undefined = undefined> {
	getInput(): Input
	getTurn(): Continuation extends ContractSchema
		? { type: 'start' } | { type: 'resume'; continuation: Infer<Continuation> }
		: { type: 'start' }
	getChildResult(id: string): Promise<ChildResult>
}

const nodeConstructionToken = Symbol('Node construction')

export class Node<
	Input extends ContractSchema | undefined,
	Output extends ContractSchema,
	Error extends ContractSchema | undefined = undefined,
	Continuation extends ContractSchema | undefined = undefined,
> {
	private readonly outputSchema: Output
	private readonly errorSchema: Error | undefined
	private readonly continuationSchema: Continuation | undefined
	private readonly inputSchema: Input | undefined
	private readonly runDefinition: (
		context: ExecutionContext<Input extends ContractSchema ? Infer<Input> : undefined, Continuation>,
	) => RawNodeOutcome<Output, Error, Continuation> | Promise<RawNodeOutcome<Output, Error, Continuation>>

	private constructor(
		token: typeof nodeConstructionToken,
		definition: Definition<Output, Input, Error, Continuation>,
	) {
		if (token !== nodeConstructionToken) throw new TypeError('Invalid Node construction')
		this.runDefinition = definition.run
		this.outputSchema = definition.output
		this.errorSchema = definition.error
		this.continuationSchema = definition.continuation
		this.inputSchema = definition.input
	}

	static from<
		Output extends ContractSchema,
		Input extends ContractSchema | undefined = undefined,
		Error extends ContractSchema | undefined = undefined,
		Continuation extends ContractSchema | undefined = undefined,
	>(
		definition: {
			output: JSONCompatible<Infer<Output>> extends true ? Output : never
			run: (
				context: ExecutionContext<Input extends ContractSchema ? Infer<Input> : undefined, Continuation>,
			) => RawNodeOutcome<Output, Error, Continuation> | Promise<RawNodeOutcome<Output, Error, Continuation>>
		} & (Input extends ContractSchema
			? { input: JSONCompatible<Infer<Input>> extends true ? Input : never }
			: { input?: never }) &
			(Error extends ContractSchema
				? { error: JSONCompatible<Infer<Error>> extends true ? Error : never }
				: { error?: never }) &
			(Continuation extends ContractSchema
				? { continuation: JSONCompatible<Infer<Continuation>> extends true ? Continuation : never }
				: { continuation?: never }),
	): Node<Input, Output, Error, Continuation> {
		return new Node<Input, Output, Error, Continuation>(nodeConstructionToken, definition)
	}

	prepare = (context: PreparationContext): PreparedNodeInput<Input> => {
		if (!this.inputSchema) return { status: 'success' } as PreparedNodeInput<Input>
		try {
			const parsed = this.inputSchema.validate(context.getInput())
			if (!parsed.valid) return validationFailure('input', parsed.errors) as PreparedNodeInput<Input>
			return { status: 'success', input: parsed.value } as PreparedNodeInput<Input>
		} catch {
			return {
				status: 'failure',
				error: { code: 'execution', message: 'Node preparation failed' },
			} as PreparedNodeInput<Input>
		}
	}

	run = async (
		context: ExecutionContext<Input extends ContractSchema ? Infer<Input> : undefined, Continuation>,
	): Promise<RawNodeOutcome<Output, Error, Continuation>> => {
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

	process = (context: ProcessingContext): ProcessedNodeOutcome<Output, Error, Continuation> => {
		try {
			return processOutcome(context.getOutput(), this.outputSchema, this.errorSchema, this.continuationSchema)
		} catch {
			return { status: 'failure', error: { code: 'execution', message: 'Node processing failed' } }
		}
	}
}

export type AnyNode = Node<
	ContractSchema | undefined,
	ContractSchema,
	ContractSchema | undefined,
	ContractSchema | undefined
>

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
	errors: v.array(
		strictObjectPipe({
			path: v.array(v.or([v.string(), v.number()])),
			messages: v.array(v.string()),
		}),
	),
})
const executionFailureDetailsPipe = strictObjectPipe({ code: v.eq('execution'), message: v.string() })

function unsupportedOutcome(): ExecutionFailure {
	return { status: 'failure', error: { code: 'execution', message: 'Node returned an unsupported outcome' } }
}

function validationFailure(boundary: NodeValidationFailure['boundary'], errors: ValidationError[]): ExecutionFailure {
	return { status: 'failure', error: { code: 'validation', boundary, errors } }
}

function processOutcome<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
>(
	raw: unknown,
	outputSchema: Output,
	errorSchema: Error | undefined,
	continuationSchema: Continuation | undefined,
): ProcessedNodeOutcome<Output, Error, Continuation> {
	if (typeof raw !== 'object' || raw === null || !('status' in raw)) return unsupportedOutcome()
	const outcome = raw as Record<string, unknown>
	switch (outcome.status) {
		case 'success': {
			if (!v.validate(successOutcomePipe, raw).valid || !('value' in outcome)) return unsupportedOutcome()
			const result = outputSchema.validate(outcome.value)
			return result.valid
				? { status: 'success', value: result.value as Infer<Output> }
				: validationFailure('output', result.errors)
		}
		case 'error':
			return processDomainError(raw, outcome, errorSchema) as ProcessedNodeOutcome<Output, Error, Continuation>
		case 'failure':
			return processFailure(raw, outcome)
		case 'pause':
			return processPause(raw, outcome, continuationSchema)

		default:
			return unsupportedOutcome()
	}
}

function processPause<
	Output extends ContractSchema,
	Error extends ContractSchema | undefined,
	Continuation extends ContractSchema | undefined,
>(
	raw: object,
	outcome: Record<string, unknown>,
	continuationSchema: Continuation | undefined,
): ProcessedNodeOutcome<Output, Error, Continuation> {
	if (!continuationSchema || !v.validate(pauseOutcomePipe, raw).valid) return unsupportedOutcome()
	if (!('continuation' in outcome) || !('pause' in outcome)) return unsupportedOutcome()
	const result = continuationSchema.validate(outcome.continuation)
	if (!result.valid) return validationFailure('continuation', result.errors)
	if (typeof outcome.pause !== 'object' || outcome.pause === null) return unsupportedOutcome()
	const validatedPause = v.validate(pauseVariantPipe, outcome.pause)
	if (!validatedPause.valid) return unsupportedOutcome()
	switch (validatedPause.value.type) {
		case 'wait':
			return {
				status: 'pause',
				continuation: result.value as Infer<NonNullable<Continuation>>,
				pause: { type: 'wait', duration: validatedPause.value.duration },
			} as ProcessedNodeOutcome<Output, Error, Continuation>
		case 'call': {
			const children = v.validate(childRequestsPipe, validatedPause.value.children)
			if (!children.valid) return unsupportedOutcome()
			return {
				status: 'pause',
				continuation: result.value as Infer<NonNullable<Continuation>>,
				pause: { type: 'call', children: children.value },
			} as ProcessedNodeOutcome<Output, Error, Continuation>
		}
		default:
			return unsupportedOutcome()
	}
}

function processDomainError<Error extends ContractSchema | undefined>(
	raw: object,
	outcome: Record<string, unknown>,
	errorSchema: Error | undefined,
): DomainError<Error extends ContractSchema ? Infer<Error> : never> | ExecutionFailure {
	if (!errorSchema || !v.validate(domainErrorOutcomePipe, raw).valid || !('error' in outcome))
		return unsupportedOutcome()
	const result = errorSchema.validate(outcome.error)
	if (!result.valid) return validationFailure('error', result.errors)
	return { status: 'error', error: result.value as Error extends ContractSchema ? Infer<Error> : never }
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
