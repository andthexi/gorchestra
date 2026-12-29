import type { SchemaValue } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

import { resolutionErrorSchema } from '../resolution/resolver.js'
import type { IsSchema } from '../types.js'
import { nodeReferenceSchema, pinnedNodeReferenceSchema, validationErrorSchema } from '../types.js'
import { childRequestSchema } from './types.js'

export const pauseSchema = s.discriminate('type', {
	wait: s.object({ type: s.is('wait') }),
	schedule: s.object({ type: s.is('schedule'), duration: s.number().gt(0) }),
	call: s.object({ type: s.is('call'), children: s.record(s.string(), childRequestSchema).nonEmpty() }),
})
type Pause = SchemaValue<typeof pauseSchema>

export type NodeOutcome<Output, Error, Continuation> =
	| IsSchema<Output, { status: 'success'; value: SchemaValue<Output> }, { status: 'success'; value?: undefined }>
	| IsSchema<Error, { status: 'error'; error: SchemaValue<Error> }, { status: 'error'; error?: undefined }>
	| IsSchema<
			Continuation,
			{ status: 'pause'; pause: Pause; continuation: SchemaValue<Continuation> },
			{ status: 'pause'; pause: Pause; continuation?: undefined }
	  >

export const failureErrorSchema = s.discriminate('code', {
	validation: validationErrorSchema,
	execution: s.object({
		code: s.is('execution'),
		phase: s.in(['admit', 'prepare', 'execute', 'fulfill', 'attest']),
	}),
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

export type FailureError = SchemaValue<typeof failureErrorSchema>
export type LifecycleFailure = { status: 'failure'; error: FailureError }

export type TerminalNodeOutcome<_Input, Output, Error> =
	Extract<NodeOutcome<Output, Error, undefined>, { status: 'success' | 'error' }> | LifecycleFailure
