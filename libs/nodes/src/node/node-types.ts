import type { AnySchema } from 'ajv/dist/2020.js'

import type { Binding, BindingAuthoringFactory } from '../binding'
import type { CompiledContract } from '../contracts'
import type { JSONValue } from '../json'
import type { NodeOutcome } from './callbacks'
import type { Node } from './node'

type StageOutcome<O extends JSONValue | undefined, E extends JSONValue, C extends JSONValue> =
	NodeOutcome<Exclude<O, undefined>, E, C> | (undefined extends O ? { status: 'success'; value?: undefined } : never)

type AccumulatorInput<Input extends JSONValue | undefined> = [Input] extends [undefined]
	? Record<never, never>
	: { input: Input }

type StepInput<I extends JSONValue | undefined, O extends JSONValue> = [I] extends [undefined]
	? { output: O }
	: { input: I; output: O }

export type BindingAccumulator<
	Input extends JSONValue | undefined,
	Steps extends Record<string, unknown>,
> = AccumulatorInput<Input> & { steps: { [Id in keyof Steps]: Steps[Id] } }

export type BindingReturnFactory<
	Value extends JSONValue,
	Input extends JSONValue | undefined,
	Steps extends Record<string, unknown>,
> = BindingAuthoringFactory<Value, BindingAccumulator<Input, Steps>>

type BindingVisibility = { input: boolean; steps: readonly string[] }

export type StageAddressTypes = {
	continuation: JSONValue
	finalizer: boolean
	steps: { id: string; node: StageAddressTypes }
}

export type StageTypes = {
	address: StageAddressTypes
	initialOutput: JSONValue | undefined
	initialError: JSONValue
	steps: Record<string, { input?: JSONValue; output: JSONValue }>
	preparation: JSONValue | undefined
	workOutcome: StageOutcome<JSONValue | undefined, JSONValue, JSONValue>
	outcome: StageOutcome<JSONValue | undefined, JSONValue, JSONValue>
}

export type InitialTypes<
	I extends JSONValue | undefined,
	O extends JSONValue | undefined,
	E extends JSONValue,
	C extends JSONValue,
> = {
	address: { continuation: C; finalizer: false; steps: never }
	initialOutput: O
	initialError: E
	steps: Record<never, never>
	preparation: I
	workOutcome: StageOutcome<O, E, C>
	outcome: StageOutcome<O, E, C>
}

export type SequenceTypes<
	Input extends JSONValue | undefined,
	Output extends JSONValue,
	Error extends JSONValue = never,
	Continuation extends JSONValue = never,
> = Omit<InitialTypes<Input, Input, Error, Continuation>, 'address' | 'preparation' | 'outcome'> & {
	address: { continuation: Continuation; finalizer: true; steps: never }
	preparation: Input | undefined
	outcome: InitialTypes<Input, Input, Error, Continuation>['outcome'] | NodeOutcome<Output>
}

export type AppendedSequenceTypes<
	Stages extends StageTypes,
	Id extends string,
	I extends JSONValue | undefined,
	O extends JSONValue,
	S extends StageTypes,
	Output extends JSONValue,
> = {
	initialOutput: Stages['initialOutput']
	initialError: Stages['initialError']
	steps: Stages['steps'] & Record<Id, StepInput<I, O>>
	address: {
		continuation: Stages['address']['continuation']
		finalizer: true
		steps: Stages['address']['steps'] | { id: Id; node: S['address'] }
	}
	preparation: Stages['preparation'] | S['preparation'] | undefined
	workOutcome: Stages['workOutcome'] | S['outcome']
	outcome: Stages['workOutcome'] | S['outcome'] | NodeOutcome<Output>
}

export type AnyNode = Node<JSONValue | undefined, JSONValue, JSONValue, JSONValue, StageTypes>

export type RetainedDefinition = {
	run: (...args: never[]) => unknown
	input: CompiledContract<JSONValue> | undefined
	output: CompiledContract<JSONValue>
	error: CompiledContract<JSONValue> | undefined
	continuation: CompiledContract<JSONValue> | undefined
	steps: readonly ({
		id: string
		node: AnyNode
	} & (
		| { input?: never; bindingVisibility?: never }
		| { input: Binding<JSONValue, never>; bindingVisibility: BindingVisibility }
	))[]
	finalizer:
		| { type: 'initial' }
		| { type: 'binding'; binding: Binding<JSONValue, never>; bindingVisibility: BindingVisibility }
		| undefined
	publicOutput: CompiledContract<JSONValue>
	publicError: AnySchema | undefined
}
