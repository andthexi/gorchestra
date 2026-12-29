import type { Schema, SchemaValue } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

import { resolutionErrorSchema } from '../resolution/resolver.js'
import type { IsSchema, Result } from '../types.js'
import { childRequestSchema, nodeReferenceSchema, pinnedNodeReferenceSchema, validationErrorSchema } from '../types.js'

export const failureErrorSchema = s.discriminate('code', {
	validation: validationErrorSchema,
	execution: s.object({ code: s.is('execution'), phase: s.in(['prepare', 'execute', 'settle']) }),
	'child-duplicate': s.object({ code: s.is('child-duplicate'), keys: s.list(s.string()) }),
	'child-resolution': s.object({
		code: s.is('child-resolution'),
		failures: s.list(
			s.object({
				key: s.string(),
				node: s.or([nodeReferenceSchema, pinnedNodeReferenceSchema]),
				cause: resolutionErrorSchema,
			}),
		),
	}),
	resolution: s.object({
		code: s.is('resolution'),
		node: s.or([nodeReferenceSchema, pinnedNodeReferenceSchema]),
		cause: resolutionErrorSchema,
	}),
	interrupted: s.object({ code: s.is('interruped') }),
})
type FailureError = SchemaValue<typeof failureErrorSchema>

export const pauseSchema = s.discriminate('type', {
	wait: s.object({ type: s.is('wait') }),
	schedule: s.object({ type: s.is('schedule'), duration: s.number().gt(0) }),
	call: s.object({ type: s.is('call'), children: s.record(s.string(), childRequestSchema).nonEmpty() }),
})
type Pause = SchemaValue<typeof pauseSchema>

export type NodeOutcome<Output, Error, Continuation> =
	| IsSchema<Output, { status: 'success'; value: SchemaValue<Output> }, { status: 'success'; value?: never }>
	| IsSchema<Error, { status: 'error'; error: SchemaValue<Error> }, { status: 'error'; error?: never }>
	| IsSchema<
			Continuation,
			{ status: 'pause'; pause: Pause; continuation: SchemaValue<Continuation> },
			{ status: 'pause'; pause: Pause; continuation?: never }
	  >
	| { status: 'failure'; error: FailureError }

type TerminalNodeOutcome<_Input, Output, Error> = Extract<
	NodeOutcome<Output, Error, undefined>,
	{ status: 'success' | 'error' | 'failure' }
>
type ChildOutcome<Input, Output, Error> = { status: 'pending' } | TerminalNodeOutcome<Input, Output, Error>
type ChildOutcomeError =
	| { type: 'storage' }
	| { type: 'claim-lost' }
	| { type: 'not-found'; target: { type: 'child'; parent: string; key: string } }

export interface ExecutionContext<Input, Continuation> {
	getInput(): IsSchema<Input, SchemaValue<Input>, undefined>
	getTurn(): IsSchema<
		Continuation,
		{ type: 'start' } | { type: 'resume'; continuation: SchemaValue<Continuation> },
		{ type: 'start' } | { type: 'resume'; continuation?: never }
	>
	getChildOutcome<Input, Output, Error>(
		key: string,
	): Promise<Result<ChildOutcome<Input, Output, Error>, ChildOutcomeError>>
}

export type PreparedNodeInput<Input> =
	| IsSchema<Input, { status: 'success'; input: SchemaValue<Input> }, { status: 'success' }>
	| { status: 'failure'; error: Extract<FailureError, { code: 'execution' | 'validation' }> }

export type ContractDefintions<Keys extends string[]> = Partial<Record<Keys[number], Schema | undefined>>
export type ContractDefinitionSchema<Definition, Key extends PropertyKey> = Key extends keyof Definition
	? Definition[Key]
	: undefined
export type ContractSchemaDefintionValue<Definition, Key extends PropertyKey> = Key extends keyof Definition
	? SchemaValue<Definition[Key]>
	: never
