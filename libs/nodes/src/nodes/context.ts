import type { Schema, SchemaValue } from '@gorchestra/schema-language'

import type { LifecycleFailure, NodeOutcome } from './outcomes.js'
import type { ChildLookup, ContractDefinition } from './types.js'

type LifecycleRequest = {
	readonly contract?: ContractDefinition
	readonly input?: unknown
}

// 1. Admit

export type AdmitContext = {
	readonly request: LifecycleRequest
}

export type AdmitSuccess = {
	readonly status: 'success'
	readonly input?: unknown
}

export type AdmitResult = AdmitSuccess | LifecycleFailure

// 2. Prepare

export type PrepareContext = {
	readonly request: LifecycleRequest
	readonly admit: AdmitSuccess
}

export type PrepareSuccess<Input extends Schema | undefined = Schema | undefined> = Input extends Schema
	? { readonly status: 'success'; readonly input: SchemaValue<Input> }
	: { readonly status: 'success'; readonly input?: undefined }

export type PrepareResult<Input extends Schema | undefined = Schema | undefined> =
	PrepareSuccess<Input> | LifecycleFailure

// 3. Execute

export type Turn<Continuation extends Schema | undefined = Schema | undefined> =
	| { readonly type: 'start' }
	| (Continuation extends Schema
			? { readonly type: 'resume'; readonly continuation: SchemaValue<Continuation> }
			: { readonly type: 'resume'; readonly continuation?: undefined })

export type ExecuteContext<
	Input extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = {
	readonly request: LifecycleRequest
	readonly admit: AdmitSuccess
	readonly prepare: PrepareSuccess<Input>
	readonly turn: Turn<Continuation>
	readonly getChildOutcome: ChildLookup
}

export type RunContext<
	Input extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = {
	getInput(): ExecuteContext<Input, Continuation>['prepare']['input']
	getTurn(): ExecuteContext<Input, Continuation>['turn']
	getChildOutcome: ExecuteContext<Input, Continuation>['getChildOutcome']
}

export type ExecuteSuccess<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = NodeOutcome<Output, Error, Continuation>

export type ExecuteResult<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = ExecuteSuccess<Output, Error, Continuation> | LifecycleFailure

// 4. Fulfill

export type FulfillContext<
	Input extends Schema | undefined = Schema | undefined,
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = {
	readonly request: LifecycleRequest
	readonly admit: AdmitSuccess
	readonly prepare: PrepareSuccess<Input>
	readonly execute: ExecuteSuccess<Output, Error, Continuation>
}

export type FulfillSuccess<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = NodeOutcome<Output, Error, Continuation>

export type FulfillResult<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = FulfillSuccess<Output, Error, Continuation> | LifecycleFailure

// 5. Attest

export type AttestContext<
	Input extends Schema | undefined = Schema | undefined,
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = {
	readonly request: LifecycleRequest
	readonly admit: AdmitSuccess
	readonly prepare: PrepareSuccess<Input>
	readonly execute: ExecuteSuccess<Output, Error, Continuation>
	readonly fulfill: Extract<FulfillSuccess<Output, Error, Continuation>, { status: 'success' | 'error' }>
}

export type AttestResult<
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> = Extract<NodeOutcome<Output, Error, Continuation>, { status: 'success' | 'error' }> | LifecycleFailure
