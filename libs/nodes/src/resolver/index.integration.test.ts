import { s } from '@gorchestra/schema-language'
import { expect, it } from 'vitest'

import { Node } from '../node/index.js'
import { Source } from '../source/index.js'
import type { NodeMetadata, PackageMetadata, PackageVersionMetadata, SourceResult } from '../source/index.js'
import { NodeResolver } from './index.js'

it('selects an opaque version, acquires its Node, and reloads the exact pin', async () => {
	let selections = 0
	let acquisitions = 0
	let executions = 0
	const greeting = Node.from({
		input: s.string(),
		output: s.string(),
		run: (context) => {
			executions += 1
			return { status: 'success', value: `hello ${context.getInput()}` }
		},
	})
	class GreetingSource extends Source {
		listPackages(): Promise<SourceResult<PackageMetadata[], never>> {
			return Promise.resolve({
				status: 'success',
				value: [{ id: 'greetings', description: '', defaultVersion: 'opaque@release/7' }],
			})
		}
		getPackage(packageId: string): Promise<SourceResult<PackageMetadata, 'package'>> {
			return Promise.resolve(
				packageId === 'greetings'
					? {
							status: 'success',
							value: { id: packageId, description: '', defaultVersion: 'opaque@release/7' },
						}
					: { status: 'not-found', target: 'package' },
			)
		}
		listVersions(packageId: string): Promise<SourceResult<PackageVersionMetadata[], 'package'>> {
			return Promise.resolve(
				packageId === 'greetings'
					? { status: 'success', value: [{ version: 'opaque@release/7', description: '' }] }
					: { status: 'not-found', target: 'package' },
			)
		}
		getVersion(
			packageId: string,
			selector?: string,
		): Promise<SourceResult<PackageVersionMetadata, 'package' | 'version'>> {
			expect(packageId).toBe('greetings')
			expect(selector).toBe('stable')
			selections += 1
			return Promise.resolve({ status: 'success', value: { version: 'opaque@release/7', description: '' } })
		}
		listNodes(packageId: string, version: string): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>> {
			return Promise.resolve(
				packageId === 'greetings' && version === 'opaque@release/7'
					? { status: 'success', value: [{ name: 'greet', description: '' }] }
					: { status: 'not-found', target: 'version' },
			)
		}
		getNode(
			packageId: string,
			version: string,
			nodeName: string,
		): Promise<SourceResult<typeof greeting, 'package' | 'version' | 'node'>> {
			expect(packageId).toBe('greetings')
			expect(version).toBe('opaque@release/7')
			acquisitions += 1
			return Promise.resolve(
				nodeName === 'greet' ? { status: 'success', value: greeting } : { status: 'not-found', target: 'node' },
			)
		}
	}
	const source = new GreetingSource()
	expect(source).toBeInstanceOf(Source)
	const resolver = new NodeResolver({ sources: { local: source } })

	const resolved = await resolver.resolve({
		source: 'local',
		package: 'greetings',
		node: 'greet',
		selector: 'stable',
	})
	expect(resolved).toEqual({
		status: 'success',
		node: greeting,
		reference: { source: 'local', package: 'greetings', node: 'greet', version: 'opaque@release/7' },
	})
	if (resolved.status !== 'success') throw new Error('Expected selected Node')
	expect(resolved.node).toBe(greeting)
	expect(selections).toBe(1)
	expect(acquisitions).toBe(1)
	expect(executions).toBe(0)

	const prepared = await resolved.node.prepare('world')
	expect(prepared).toEqual({ status: 'success', input: 'world' })
	if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected prepared input')

	const raw = await resolved.node.execute({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
	})
	expect(raw).toEqual({ status: 'success', value: 'hello world' })
	expect(executions).toBe(1)

	const processed = await resolved.node.settle(raw)
	expect(processed).toEqual({ status: 'success', value: 'hello world' })

	const loaded = await resolver.load(resolved.reference)
	expect(loaded).toEqual({ status: 'success', node: greeting })
	expect(loaded.status === 'success' && loaded.node).toBe(greeting)
	expect(selections).toBe(1)
	expect(acquisitions).toBe(1)

	const resolvedAgain = await resolver.resolve({
		source: 'local',
		package: 'greetings',
		node: 'greet',
		selector: 'stable',
	})
	expect(resolvedAgain).toEqual(resolved)
	expect(selections).toBe(2)
	expect(acquisitions).toBe(1)
	expect(executions).toBe(1)
})

it('maps a Source Node absence precisely and acquires an existing pinned Node without execution', async () => {
	let nodeEffects = 0
	let selections = 0
	let acquisitions = 0
	const node = Node.from({
		output: s.string(),
		run: () => {
			nodeEffects += 1
			return { status: 'success', value: 'unused' }
		},
	})
	class LocalSource extends Source {
		listPackages(): Promise<SourceResult<PackageMetadata[], never>> {
			return Promise.resolve({ status: 'success', value: [] })
		}
		getPackage(): Promise<SourceResult<PackageMetadata, 'package'>> {
			return Promise.resolve({ status: 'failure', error: 'package metadata unavailable' })
		}
		listVersions(): Promise<SourceResult<PackageVersionMetadata[], 'package'>> {
			return Promise.resolve({ status: 'failure', error: 'version metadata unavailable' })
		}
		getVersion(): Promise<SourceResult<PackageVersionMetadata, 'package' | 'version'>> {
			expect(arguments.length).toBe(1)
			selections += 1
			return Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } })
		}
		listNodes(): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>> {
			return Promise.resolve({ status: 'success', value: [] })
		}
		getNode(
			_packageId: string,
			version: string,
			nodeName: string,
		): Promise<SourceResult<typeof node, 'package' | 'version' | 'node'>> {
			acquisitions += 1
			if (version !== 'v1') return Promise.resolve({ status: 'not-found', target: 'version' })
			return Promise.resolve(
				nodeName === 'entry' ? { status: 'success', value: node } : { status: 'not-found', target: 'node' },
			)
		}
	}
	const resolver = new NodeResolver({ sources: { local: new LocalSource() } })

	const missing = await resolver.resolve({ source: 'local', package: 'example', node: 'missing' })
	expect(missing).toEqual({ status: 'failure', error: { code: 'not-found', target: 'node' } })
	expect(selections).toBe(1)
	expect(acquisitions).toBe(1)
	expect(nodeEffects).toBe(0)

	const loaded = await resolver.load({ source: 'local', package: 'example', node: 'entry', version: 'v1' })
	expect(loaded).toEqual({ status: 'success', node })
	expect(selections).toBe(1)
	expect(acquisitions).toBe(2)
	expect(nodeEffects).toBe(0)
})
