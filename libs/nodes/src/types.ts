import type { SyncSchema } from '@gorchestra/schema-language'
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
}
const childRequestSchema: SyncSchema<ChildRequest> = s.object({
	node: s.or([nodeReferenceSchema, pinnedNodeReferenceSchema]),
	input: s.optional(s.unknown())
})

export const childRequestsSchema: SyncSchema<Record<string, ChildRequest>> = s
	.record(s.string(), childRequestSchema)
	.nonEmpty()
