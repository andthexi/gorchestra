import type { Schema, SchemaDescription, SyncSchema } from '@gorchestra/schema-language'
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

export type ChildRequest = {
	node: NodeReference | PinnedNodeReference
	input?: unknown
	contract: {
		input?: SchemaDescription
		output?: SchemaDescription
		error?: SchemaDescription
	}
}
export const childRequestSchema = s.object({
	node: s.or([nodeReferenceSchema, pinnedNodeReferenceSchema]),
	input: s.optional(s.unknown()),
	contract: s.object({
		input: s.optional(s.unknown<SchemaDescription>()), // TODO: update to actual schema of schema description
		output: s.optional(s.unknown<SchemaDescription>()), // TODO: make keys of values that are undefined in objects optional
		error: s.optional(s.unknown<SchemaDescription>()),
	}),
}) as SyncSchema<ChildRequest>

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
