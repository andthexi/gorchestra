import type { AnySchema } from 'ajv/dist/2020.js'

import type { Binding } from '../binding'
import type { CompiledContract } from '../contracts'
import type { JSONValue } from '../json'
import type { NodeOutcome } from './callbacks'
import type { Node } from './node'

export type StageAddressTypes = {
	continuation: JSONValue
	finalizer: boolean
	steps: { id: string; node: StageAddressTypes }
}

export type StageTypes = {
	address: StageAddressTypes
	initialOutput: JSONValue
	initialError: JSONValue
	steps: Record<string, { input: JSONValue; output: JSONValue }>
	preparation: JSONValue | undefined
	workOutcome: NodeOutcome<JSONValue, JSONValue, JSONValue>
	outcome: NodeOutcome<JSONValue, JSONValue, JSONValue>
}

export type InitialTypes<I extends JSONValue, O extends JSONValue, E extends JSONValue, C extends JSONValue> = {
	address: { continuation: C; finalizer: false; steps: never }
	initialOutput: O
	initialError: E
	steps: Record<never, never>
	preparation: I
	workOutcome: NodeOutcome<O, E, C>
	outcome: NodeOutcome<O, E, C>
}

export type AnyNode = Node<JSONValue, JSONValue, JSONValue, JSONValue, StageTypes>

export type RetainedDefinition = {
	run: (...args: never[]) => unknown
	input: CompiledContract<JSONValue>
	output: CompiledContract<JSONValue>
	error: CompiledContract<JSONValue> | undefined
	continuation: CompiledContract<JSONValue> | undefined
	steps: readonly {
		id: string
		node: Node<JSONValue, JSONValue, JSONValue, JSONValue, StageTypes>
		input?: Binding
	}[]
	finalizer: { type: 'initial' } | { type: 'binding'; binding: Binding } | undefined
	publicOutput: CompiledContract<JSONValue>
	publicError: AnySchema | undefined
}
