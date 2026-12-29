import type { Schema, SyncSchema } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

export const nonblankStringSchema: SyncSchema<string> = s.string().min(1)

export type NodeReference = {
	source: string
	package: string
	node: string
	selector?: string | undefined
}
export const nodeReferenceSchema: SyncSchema<NodeReference> = s.object({
	source: nonblankStringSchema,
	package: nonblankStringSchema,
	node: nonblankStringSchema,
	selector: s.optional(nonblankStringSchema),
})

export type PinnedNodeReference = {
	source: string
	package: string
	node: string
	version: string
}

export const pinnedNodeReferenceSchema: SyncSchema<PinnedNodeReference> = s.object({
	source: nonblankStringSchema,
	package: nonblankStringSchema,
	node: nonblankStringSchema,
	version: nonblankStringSchema,
})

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
