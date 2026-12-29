import type { Schema, SchemaDescription, SchemaValue, SyncSchema } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

import type { NodeReference, PinnedNodeReference, Result } from '../types.js'
import { nodeReferenceSchema, pinnedNodeReferenceSchema } from '../types.js'
import type { TerminalNodeOutcome } from './outcomes.js'

export type ContractDefinition = {
	input?: SchemaDescription
	output?: SchemaDescription
	error?: SchemaDescription
}

export type ContractDefintions<Keys extends string[]> = Partial<Record<Keys[number], Schema | undefined>>
export type ContractDefinitionSchema<Definition, Key extends PropertyKey> = Key extends keyof Definition
	? Definition[Key]
	: undefined
export type ContractSchemaDefintionValue<Definition, Key extends PropertyKey> = Key extends keyof Definition
	? SchemaValue<Definition[Key]>
	: never

export type ChildRequest = {
	node: NodeReference | PinnedNodeReference
	input?: unknown
	contract: ContractDefinition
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

type ChildOutcome<Input, Output, Error> = { status: 'pending' } | TerminalNodeOutcome<Input, Output, Error>
type ChildOutcomeError =
	| { type: 'storage' }
	| { type: 'claim-lost' }
	| { type: 'not-found'; target: { type: 'child'; parent: string; key: string } }

export type ChildLookup = <Input, Output, Error>(
	key: string,
) => Promise<Result<ChildOutcome<Input, Output, Error>, ChildOutcomeError>>
