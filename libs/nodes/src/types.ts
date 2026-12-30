import type { Schema } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

export type { NodeReference, PinnedNodeReference } from '@gorchestra/schema-language'

export const validationErrorSchema = s.object({
	code: s.is('validation'),
	errors: s.list(
		s.object({
			path: s.list(s.or([s.string(), s.number().int()])),
			messages: s.list(s.string()),
		}),
	),
})

export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }

export type MaybePromise<T> = T | Promise<T>

export type IsSchema<Condition, TrueCase, FalseCase> = Condition extends Schema ? TrueCase : FalseCase
