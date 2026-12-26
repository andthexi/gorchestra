export type JSONValue = null | boolean | number | string | readonly JSONValue[] | { readonly [key: string]: JSONValue }

export type NodeReference = {
	source: string
	package: string
	node: string
	selector?: string | undefined
	version?: never
}

export type ChildRequest = { node: NodeReference | PinnedNodeReference; input?: unknown }

export type PinnedNodeReference = {
	source: string
	package: string
	node: string
	version: string
	selector?: never
}
