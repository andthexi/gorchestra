import type { ChildOutcomeError, NodeReference, NodeResolver, JSONValue } from '@gorchestra/nodes'

import type { Result } from '../result.js'
import type { Call, EngineError, Store } from '../types/index.js'

type ClaimFailure = Extract<ChildOutcomeError, { type: 'storage' | 'claim-lost' }>
export type ClaimScopePort = {
	transaction<Value>(
		operation: () => Promise<Value>,
		closeAfterCommit?: boolean | ((value: Value) => boolean),
	): Promise<Result<Value, ClaimFailure>>
	close(): Promise<ClaimFailure | undefined>
	heartbeat(): Promise<Result<void, ClaimFailure>>
}

export type EngineConfiguration = {
	store: Store
	resolver: NodeResolver
	heartbeat: { intervalMs: number; timeoutMs: number }
}

export type AdmitRequest = { node: NodeReference; input?: JSONValue }
export type ClaimContext = { call: Call; roundOrder: number; token: string; scope: ClaimScopePort }
export type Acquisition = { status: 'empty' } | ({ status: 'acquired' } & ClaimContext)
export type AcquisitionResult = Result<Acquisition, EngineError>
export type { ClaimFailure }
