import { Node, NodeResolver, Source } from '@gorchestra/nodes'
import type { AnyNode, LoadResult, SourceResult } from '@gorchestra/nodes'
import { s } from '@gorchestra/schema-language'

import { admit } from '../engine/admission/index.js'
import { createEngineTestHarness } from './engine-harness.js'
import { InMemoryStore } from './in-memory-store/index.js'

class FixtureSource extends Source {
	readonly #node: Extract<LoadResult, { status: 'success' }>['node']

	constructor(node: Extract<LoadResult, { status: 'success' }>['node']) {
		super()
		this.#node = node
	}

	listPackages() {
		return Promise.resolve({
			status: 'success' as const,
			value: [{ id: 'pkg', description: '', defaultVersion: 'v1' }],
		})
	}

	getPackage() {
		return Promise.resolve({
			status: 'success' as const,
			value: { id: 'pkg', description: '', defaultVersion: 'v1' },
		})
	}

	listVersions() {
		return Promise.resolve({ status: 'success' as const, value: [{ version: 'v1', description: '' }] })
	}

	getVersion() {
		return Promise.resolve({ status: 'success' as const, value: { version: 'v1', description: '' } })
	}

	listNodes() {
		return Promise.resolve({ status: 'success' as const, value: [{ name: 'entry', description: '' }] })
	}

	getNode(
		_packageId: string,
		version: string,
		_nodeName: string,
	): Promise<SourceResult<Extract<LoadResult, { status: 'success' }>['node'], 'package' | 'version' | 'node'>> {
		return Promise.resolve(
			version === 'v1' ? { status: 'success', value: this.#node } : { status: 'not-found', target: 'version' },
		)
	}
}

export async function createEngineTestFixture(
	node: AnyNode = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'done' }) }),
) {
	const store = new InMemoryStore()
	const resolver = new NodeResolver({ sources: { catalog: new FixtureSource(node) } })
	const heartbeat = { intervalMs: 30_000, timeoutMs: 60_000 }
	const harness = createEngineTestHarness(
		store,
		resolver,
		heartbeat,
		() => Promise.resolve(),
		() => Promise.resolve(() => {}),
	)
	const result = await admit(store, resolver, () => Promise.resolve(), {
		node: { source: 'catalog', package: 'pkg', node: 'entry' },
	})
	if (!result.ok) throw new Error('Expected fixture admission')
	return { store, resolver, heartbeat, harness, node, callId: result.value.id }
}
