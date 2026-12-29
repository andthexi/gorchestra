import type { SchemaValue, SyncSchema } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

import { Node } from '../nodes/index.js'
import { nonblankStringSchema } from '../types.js'

const sourceResultSchema = <T, const Targets extends readonly string[]>(
	value: SyncSchema<T>,
	notFoundTargets: Targets,
): SyncSchema<
	| { status: 'success'; value: T }
	| { status: 'not-found'; target: Targets[number] }
	| { status: 'failure'; error: string }
> =>
	s.discriminate('status', {
		success: s.object({ status: s.is('success'), value }),
		'not-found': s.object({ status: s.is('not-found'), target: s.in(notFoundTargets) }),
		failure: s.object({ status: s.is('failure'), error: s.string() }),
	})

const getVersionResultSchema = sourceResultSchema(
	s.object({ version: nonblankStringSchema, description: s.string() }),
	['package', 'version'],
)
export type GetVersionResult = SchemaValue<typeof getVersionResultSchema>

const getNodeResultSchema = sourceResultSchema(s.unknown<Node>(), ['package', 'version', 'node'])
export type GetNodeResult = SchemaValue<typeof getNodeResultSchema>

export type Source = {
	getVersion(packageId: string, selector?: string): Promise<GetVersionResult>
	getNode(packageId: string, version: string, nodeName: string): Promise<GetNodeResult>
}

export class SourceWrapper {
	async getVersion(source: Source, packageId: string, selector?: string): Promise<GetVersionResult> {
		try {
			const version = await source.getVersion(packageId, selector)
			return getVersionResultSchema.assert(version)
		} catch {
			return { status: 'failure', error: 'Package version selection failed' }
		}
	}

	async getNode(source: Source, packageId: string, version: string, nodeName: string): Promise<GetNodeResult> {
		try {
			const node = await source.getNode(packageId, version, nodeName)
			const validated = getNodeResultSchema.assert(node)
			if (validated.status !== 'success') return validated
			if (!(validated.value instanceof Node)) throw new TypeError('not a node instance')
			return validated
		} catch {
			return { status: 'failure', error: 'Node acquisition failed' }
		}
	}
}

if (import.meta.vitest) {
	const { expect, it, vi } = import.meta.vitest
	const createSource = (node: Node) => ({
		getVersion: vi.fn<Source['getVersion']>(() =>
			Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } }),
		),
		getNode: vi.fn<Source['getNode']>(() => Promise.resolve({ status: 'success', value: node })),
	})

	it('forwards provider receiver and exact version-selection arguments', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const source = createSource(node)
		source.getVersion.mockImplementation(function (this: Source, packageId, selector) {
			expect(this).toBe(source)
			expect(packageId).toBe(' package ')
			expect(selector).toBe(' selector ')
			return Promise.resolve({ status: 'success', value: { version: ' exact/version ', description: '' } })
		})
		const result = await new SourceWrapper().getVersion(source, ' package ', ' selector ')
		expect(source.getVersion).toHaveBeenCalledExactlyOnceWith(' package ', ' selector ')
		expect(result).toEqual({ status: 'success', value: { version: ' exact/version ', description: '' } })
	})

	it('returns the acquired Node identity without executing it', async () => {
		let effects = 0
		const node = Node.from({
			run: () => {
				effects += 1
				return { status: 'success' }
			},
		})
		const source = createSource(node)
		source.getNode.mockImplementation(function (this: Source) {
			expect(this).toBe(source)
			return Promise.resolve({ status: 'success', value: node })
		})
		const result = await new SourceWrapper().getNode(source, 'pkg', 'v1', 'entry')
		if (result.status !== 'success') throw new Error('Expected Node acquisition')
		expect(result.value).toBe(node)
		expect(source.getNode).toHaveBeenCalledExactlyOnceWith('pkg', 'v1', 'entry')
		expect(effects).toBe(0)
	})

	it('passes through operation-scoped absence and returned provider failures', async () => {
		const source = createSource(Node.from({ run: () => ({ status: 'success' }) }))
		const wrapper = new SourceWrapper()
		source.getVersion.mockResolvedValue({ status: 'not-found', target: 'version' })
		expect(await wrapper.getVersion(source, 'pkg')).toEqual({ status: 'not-found', target: 'version' })
		source.getNode.mockResolvedValue({ status: 'not-found', target: 'node' })
		expect(await wrapper.getNode(source, 'pkg', 'v1', 'entry')).toEqual({ status: 'not-found', target: 'node' })
		source.getVersion.mockResolvedValue({ status: 'failure', error: 'selection unavailable' })
		expect(await wrapper.getVersion(source, 'pkg')).toEqual({ status: 'failure', error: 'selection unavailable' })
		source.getNode.mockResolvedValue({ status: 'failure', error: 'acquisition unavailable' })
		expect(await wrapper.getNode(source, 'pkg', 'v1', 'entry')).toEqual({
			status: 'failure',
			error: 'acquisition unavailable',
		})
	})

	it('classifies provider throws and rejections without leaking their details or retrying', async () => {
		const source = createSource(Node.from({ run: () => ({ status: 'success' }) }))
		source.getVersion.mockImplementation(() => {
			throw new Error('private selection detail')
		})
		source.getNode.mockRejectedValue(new Error('private acquisition detail'))
		const wrapper = new SourceWrapper()
		expect(await wrapper.getVersion(source, 'pkg')).toEqual({
			status: 'failure',
			error: 'Package version selection failed',
		})
		expect(await wrapper.getNode(source, 'pkg', 'v1', 'entry')).toEqual({
			status: 'failure',
			error: 'Node acquisition failed',
		})
		expect(source.getVersion).toHaveBeenCalledOnce()
		expect(source.getNode).toHaveBeenCalledOnce()
	})

	it('turns malformed provider metadata and non-Node values into safe failures', async () => {
		const source = createSource(Node.from({ run: () => ({ status: 'success' }) }))
		Reflect.set(source, 'getVersion', () =>
			Promise.resolve({ status: 'success', value: { version: 42, description: '' } }),
		)
		Reflect.set(source, 'getNode', () => Promise.resolve({ status: 'success', value: {} }))
		const wrapper = new SourceWrapper()
		expect(await wrapper.getVersion(source, 'pkg')).toEqual({
			status: 'failure',
			error: 'Package version selection failed',
		})
		expect(await wrapper.getNode(source, 'pkg', 'v1', 'entry')).toEqual({
			status: 'failure',
			error: 'Node acquisition failed',
		})
	})
}
