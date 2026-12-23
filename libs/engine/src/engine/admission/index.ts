import type { NodeResolver } from '@gorchestra/nodes'

import type { Result } from '../../result.js'
import type { EngineError, CreateCallData, Store } from '../../types/index.js'
import type { AdmitRequest } from '../types.js'

export async function admit(
	store: Store,
	resolver: NodeResolver,
	publish: () => Promise<void>,
	request: AdmitRequest,
): Promise<Result<{ id: string }, EngineError>> {
	let resolved: Awaited<ReturnType<NodeResolver['resolve']>>
	try {
		resolved = await resolver.resolve(request.node)
	} catch {
		return { ok: false, error: { type: 'storage' } }
	}
	if (resolved.status === 'failure')
		return { ok: false, error: { type: 'resolution', node: request.node, cause: resolved.error } }

	const data: CreateCallData =
		request.input === undefined
			? { node: resolved.reference, tree: [] }
			: { node: resolved.reference, input: request.input, tree: [] }
	let id: string
	try {
		id = await store.tx(() => store.createCall(data))
	} catch {
		return { ok: false, error: { type: 'storage' } }
	}

	try {
		await publish()
	} catch {
		return { ok: true, value: { id } }
	}
	return { ok: true, value: { id } }
}
