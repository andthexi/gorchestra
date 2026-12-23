import { v } from 'valleyed'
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
		input: v.string().pipe((value) => value.trim()),
		output: v.string().pipe((value) => value.toUpperCase()),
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

	const prepared = resolved.node.prepare({ getInput: () => '  world  ' })
	expect(prepared).toEqual({ status: 'success', input: 'world' })
	if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected prepared input')

	const raw = await resolved.node.execute({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
	})
	expect(raw).toEqual({ status: 'success', value: 'hello world' })
	expect(executions).toBe(1)

	const processed = resolved.node.settle({ getOutput: () => raw })
	expect(processed).toEqual({ status: 'success', value: 'HELLO WORLD' })
	expect(resolved.node.settle({ getOutput: () => raw })).toEqual(processed)
	expect(executions).toBe(1)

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
		output: v.string(),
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

it('maps operation-specific absence and preserves safe acquisition failures', async () => {
	const node = Node.from({
		output: v.string(),
		run: () => ({ status: 'success', value: 'unused' }),
	})
	class OutcomeSource extends Source {
		listPackages(): Promise<SourceResult<PackageMetadata[], never>> {
			return Promise.resolve({ status: 'success', value: [] })
		}
		getPackage(): Promise<SourceResult<PackageMetadata, 'package'>> {
			return Promise.resolve({ status: 'failure', error: 'unused' })
		}
		listVersions(): Promise<SourceResult<PackageVersionMetadata[], 'package'>> {
			return Promise.resolve({ status: 'failure', error: 'unused' })
		}
		getVersion(
			_packageId: string,
			selector?: string,
		): Promise<SourceResult<PackageVersionMetadata, 'package' | 'version'>> {
			switch (selector) {
				case 'missing-package':
					return Promise.resolve({ status: 'not-found', target: 'package' })
				case 'missing-version':
					return Promise.resolve({ status: 'not-found', target: 'version' })
				case 'failure':
					return Promise.resolve({ status: 'failure', error: 'selection detail' })
				case 'reject':
					return Promise.reject(new Error('private selection detail'))
				case 'wrong-target':
					return Promise.resolve({ status: 'not-found', target: 'node' } as never)
				case 'malformed':
					return Promise.resolve({ status: 'success', value: { version: '', description: '' } })
				default:
					return Promise.resolve({ status: 'success', value: { version: 'v1', description: '' } })
			}
		}
		listNodes(): Promise<SourceResult<NodeMetadata[], 'package' | 'version'>> {
			return Promise.resolve({ status: 'success', value: [] })
		}
		getNode(
			_packageId: string,
			_version: string,
			nodeName: string,
		): Promise<SourceResult<typeof node, 'package' | 'version' | 'node'>> {
			switch (nodeName) {
				case 'missing-package':
					return Promise.resolve({ status: 'not-found', target: 'package' })
				case 'missing-version':
					return Promise.resolve({ status: 'not-found', target: 'version' })
				case 'missing-node':
					return Promise.resolve({ status: 'not-found', target: 'node' })
				case 'failure':
					return Promise.resolve({ status: 'failure', error: 'acquisition detail' })
				case 'reject':
					return Promise.reject(new Error('private acquisition detail'))
				case 'wrong-target':
					return Promise.resolve({ status: 'not-found', target: 'selector' } as never)
				case 'malformed':
					return Promise.resolve({ status: 'success', value: 'not a Node' } as never)
				default:
					return Promise.resolve({ status: 'success', value: node })
			}
		}
	}
	const resolver = new NodeResolver({ sources: { local: new OutcomeSource() } })
	const resolve = (selector: string) =>
		resolver.resolve({ source: 'local', package: 'example', node: 'entry', selector })
	const acquire = (nodeName: string) => resolver.resolve({ source: 'local', package: 'example', node: nodeName })

	expect(await resolve('missing-package')).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'package' },
	})
	expect(await resolve('missing-version')).toEqual({
		status: 'failure',
		error: { code: 'not-found', target: 'version' },
	})
	expect(await resolve('failure')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'selection detail' },
	})
	expect(await resolve('reject')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Package version selection failed' },
	})
	expect(await resolve('wrong-target')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package version selection' },
	})
	expect(await resolve('malformed')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Package version selection' },
	})

	for (const [nodeName, target] of [
		['missing-package', 'package'],
		['missing-version', 'version'],
		['missing-node', 'node'],
	] as const) {
		expect(await acquire(nodeName)).toEqual({ status: 'failure', error: { code: 'not-found', target } })
	}
	expect(await acquire('failure')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'acquisition detail' },
	})
	expect(await acquire('reject')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Node acquisition failed' },
	})
	expect(await acquire('wrong-target')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Node acquisition' },
	})
	expect(await acquire('malformed')).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Node acquisition' },
	})

	for (const [node, target] of [
		['missing-package', 'package'],
		['missing-version', 'version'],
		['missing-node', 'node'],
	] as const) {
		expect(await resolver.load({ source: 'local', package: 'example', node, version: 'v1' })).toEqual({
			status: 'failure',
			error: { code: 'not-found', target },
		})
	}
	expect(await resolver.load({ source: 'local', package: 'example', node: 'failure', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'acquisition detail' },
	})
	expect(await resolver.load({ source: 'local', package: 'example', node: 'reject', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Node acquisition failed' },
	})
	expect(await resolver.load({ source: 'local', package: 'example', node: 'wrong-target', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Node acquisition' },
	})
	expect(await resolver.load({ source: 'local', package: 'example', node: 'malformed', version: 'v1' })).toEqual({
		status: 'failure',
		error: { code: 'acquisition', message: 'Invalid Node acquisition' },
	})
})
