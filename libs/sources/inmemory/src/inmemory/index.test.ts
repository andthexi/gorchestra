import { Node } from '@gorchestra/nodes'
import { PipeError, v } from 'valleyed'
import { expect, it } from 'vitest'

import { InMemorySource } from './index.js'

function makeNode() {
	return Node.from({
		output: v.undefined(),
		run: () => ({ status: 'success', value: undefined }),
	})
}

it('accepts an empty catalog and preserves empty node listings for an existing version', async () => {
	const empty = new InMemorySource({})
	expect(await empty.listPackages()).toEqual({ status: 'success', value: [] })

	const source = new InMemorySource({
		empty: { versions: { 'opaque/release': { nodes: {} } } },
	})

	expect(await source.listPackages()).toEqual({
		status: 'success',
		value: [{ id: 'empty', description: '', defaultVersion: 'opaque/release' }],
	})
	expect(await source.getPackage('missing')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.listVersions('missing')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.getVersion('missing')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.listNodes('missing', 'v1')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.getNode('missing', 'v1', 'node')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.listNodes('empty', 'absent')).toEqual({ status: 'not-found', target: 'version' })
	expect(await source.getNode('empty', 'absent', 'node')).toEqual({ status: 'not-found', target: 'version' })
	expect(await source.listNodes('empty', 'opaque/release')).toEqual({ status: 'success', value: [] })
	expect(await source.getNode('empty', 'opaque/release', 'absent')).toEqual({
		status: 'not-found',
		target: 'node',
	})
})

it('throws the native Valleyed PipeError for invalid catalogs at every level', () => {
	const node = makeNode()
	const malformed: unknown[] = [
		{ ' ': { versions: { v1: { nodes: {} } } } },
		{ pkg: { versions: {} } },
		{ pkg: { versions: { v1: { nodes: { ' ': { node } } } } } },
		{ pkg: { versions: { v1: { nodes: { node: { node: {} } } } } } },
		{ pkg: { versions: { v1: { nodes: { node: { node: { constructor: Node } } } } } } },
		{ pkg: { versions: { v1: { nodes: { node: { node: () => undefined } } } } } },
		{ pkg: { versions: { v1: { nodes: { node: { description: 4, node } } } } } },
		{ pkg: { versions: { v1: { nodes: { node: { node, unexpected: true } } } } } },
		{ pkg: { versions: { v1: { nodes: {}, unexpected: true } } } },
		{ pkg: { versions: { v1: { nodes: {} }, unexpected: true } } },
		{ pkg: { versions: { v1: { nodes: {} } }, unexpected: true } },
	]

	for (const catalog of malformed) {
		let thrown: unknown
		try {
			new InMemorySource(catalog as never)
		} catch (error) {
			thrown = error
		}
		expect(thrown).toBeInstanceOf(PipeError)
		expect(thrown).not.toBeInstanceOf(TypeError)
	}
})

it('defaults descriptions, preserves explicit descriptions, Node instances and identity', async () => {
	const node = makeNode()
	const source = new InMemorySource({
		pkg: {
			description: ' package description ',
			versions: {
				'release/one': {
					description: ' version description ',
					nodes: { entry: { description: ' node description ', node } },
				},
				releaseTwo: { nodes: { defaulted: { node } } },
			},
		},
	})

	expect(await source.getPackage('pkg')).toEqual({
		status: 'success',
		value: { id: 'pkg', description: ' package description ', defaultVersion: 'releaseTwo' },
	})
	expect(await source.listPackages()).toEqual({
		status: 'success',
		value: [{ id: 'pkg', description: ' package description ', defaultVersion: 'releaseTwo' }],
	})
	expect(await source.listVersions('pkg')).toEqual({
		status: 'success',
		value: [
			{ version: 'release/one', description: ' version description ' },
			{ version: 'releaseTwo', description: '' },
		],
	})
	expect(await source.listNodes('pkg', 'release/one')).toEqual({
		status: 'success',
		value: [{ name: 'entry', description: ' node description ' }],
	})
	expect(await source.listNodes('pkg', 'releaseTwo')).toEqual({
		status: 'success',
		value: [{ name: 'defaulted', description: '' }],
	})
	const acquired = await source.getNode('pkg', 'release/one', 'entry')
	expect(acquired).toEqual({ status: 'success', value: node })
	if (acquired.status !== 'success') throw new Error('Expected acquired Node')
	expect(acquired.value).toBeInstanceOf(Node)
	expect(acquired.value).toBe(node)
	const forged = Object.create(Node.prototype) as ReturnType<typeof makeNode>
	expect(() => new InMemorySource({ pkg: { versions: { v1: { nodes: { forged: { node: forged } } } } } })).toThrow(
		PipeError,
	)
})

it('preserves own prototype-sensitive catalog keys without registering inherited entries', async () => {
	const node = makeNode()
	const catalog: Record<string, { versions: Record<string, { nodes: Record<string, { node: typeof node }> }> }> = {}
	const nodes: Record<string, { node: typeof node }> = {}
	for (const key of ['__proto__', 'constructor', 'toString'])
		Object.defineProperty(nodes, key, { configurable: true, enumerable: true, value: { node } })
	const versions: Record<string, { nodes: Record<string, { node: typeof node }> }> = {}
	for (const key of ['__proto__', 'constructor', 'toString'])
		Object.defineProperty(versions, key, { configurable: true, enumerable: true, value: { nodes } })
	const packageEntry = { versions }
	for (const key of ['__proto__', 'constructor', 'toString'])
		Object.defineProperty(catalog, key, { configurable: true, enumerable: true, value: packageEntry })

	const source = new InMemorySource(catalog)
	expect(await source.listPackages()).toEqual({
		status: 'success',
		value: ['__proto__', 'constructor', 'toString'].map((id) => ({
			id,
			description: '',
			defaultVersion: 'toString',
		})),
	})
	const constructorPackage = await source.getPackage('constructor')
	expect(constructorPackage).toEqual({
		status: 'success',
		value: { id: 'constructor', description: '', defaultVersion: 'toString' },
	})
	expect(await source.getPackage('toString')).toEqual({
		status: 'success',
		value: { id: 'toString', description: '', defaultVersion: 'toString' },
	})
	expect(await source.getPackage('inherited')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.getVersion('__proto__')).toEqual({
		status: 'success',
		value: { version: 'toString', description: '' },
	})
	const constructorVersion = await source.getVersion('constructor')
	expect(constructorVersion).toEqual({ status: 'success', value: { version: 'toString', description: '' } })
	const constructorVersions = await source.listVersions('constructor')
	expect(constructorVersions).toEqual({
		status: 'success',
		value: [
			{ version: '__proto__', description: '' },
			{ version: 'constructor', description: '' },
			{ version: 'toString', description: '' },
		],
	})
	for (const nodeName of ['__proto__', 'constructor', 'toString']) {
		const result = await source.getNode('constructor', '__proto__', nodeName)
		expect(result).toEqual({ status: 'success', value: node })
		if (result.status !== 'success') throw new Error('Expected own Node key')
		expect(result.value).toBe(node)
	}
	expect(await source.getNode('constructor', '__proto__', 'inheritedNode')).toEqual({
		status: 'not-found',
		target: 'node',
	})
})

it('uses native object-key order and exact opaque selector matching without fallback', async () => {
	const source = new InMemorySource({
		pkg: {
			versions: {
				first: { nodes: {} },
				'10': { nodes: {} },
				'2': { nodes: {} },
				last: { nodes: {} },
			},
		},
	})

	expect(await source.listVersions('pkg')).toEqual({
		status: 'success',
		value: [
			{ version: '2', description: '' },
			{ version: '10', description: '' },
			{ version: 'first', description: '' },
			{ version: 'last', description: '' },
		],
	})
	expect(await source.getPackage('pkg')).toEqual({
		status: 'success',
		value: { id: 'pkg', description: '', defaultVersion: 'last' },
	})
	expect(await source.getVersion('pkg')).toEqual({
		status: 'success',
		value: { version: 'last', description: '' },
	})
	expect(await source.getVersion('pkg', '2')).toEqual({
		status: 'success',
		value: { version: '2', description: '' },
	})
	expect(await source.getVersion('pkg', 'missing')).toEqual({ status: 'not-found', target: 'version' })
})

it('keeps all browsing and acquisition separate from authored Node execution', async () => {
	let effects = 0
	const node = Node.from({
		output: v.undefined(),
		run: () => {
			effects += 1
			return { status: 'success', value: undefined }
		},
	})
	const source = new InMemorySource({ pkg: { versions: { v1: { nodes: { entry: { node } } } } } })

	expect(await source.listPackages()).toMatchObject({ status: 'success' })
	expect(await source.getPackage('pkg')).toMatchObject({ status: 'success' })
	expect(await source.listVersions('pkg')).toMatchObject({ status: 'success' })
	expect(await source.getVersion('pkg')).toMatchObject({ status: 'success' })
	expect(await source.listNodes('pkg', 'v1')).toMatchObject({ status: 'success' })
	expect(await source.getNode('pkg', 'v1', 'entry')).toMatchObject({ status: 'success', value: node })
	expect(effects).toBe(0)
})
