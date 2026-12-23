import { Node } from '@gorchestra/nodes'
import { language } from '@gorchestra/schema-language'
import { PipeError, v } from 'valleyed'
import { expect, it } from 'vitest'

import { InMemorySource } from './inmemory-source.js'

const contractSchema = language.compile().string()

function makeNode() {
	return Node.from({
		output: contractSchema,
		run: () => ({ status: 'success', value: '' }),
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

it('rejects non-record catalog roots with the native PipeError', () => {
	expect(() => new InMemorySource([] as never)).toThrow(PipeError)
})

it('rejects catalogs without a validated own version and native-invalid participating keys or fields', () => {
	const node = makeNode()
	const invalidCatalogs: unknown[] = [
		{ pkg: { versions: {} } },
		{ '': { versions: { v1: { nodes: {} } } } },
		{ pkg: { versions: { '': { nodes: {} } } } },
		{ pkg: { versions: { v1: { nodes: { '': { node } } } } } },
		{ pkg: { description: 4, versions: { v1: { nodes: {} } } } },
	]

	for (const catalog of invalidCatalogs) expect(() => new InMemorySource(catalog as never)).toThrow(PipeError)
})

it('rejects malformed Node leaves through a native PipeError in nested constructor validation', () => {
	const node = {}
	const nodePipe = v.instanceOf<ReturnType<typeof makeNode>>(
		Node as unknown as abstract new (...args: unknown[]) => ReturnType<typeof makeNode>,
	)
	const nodeEntryPipe = v.object({ node: nodePipe })
	const nodeCatalogPipe = v.record(v.string().pipe(v.min(1)), nodeEntryPipe)
	const validLeaf = v.validate(nodePipe, node)
	const validEntry = v.validate(nodeEntryPipe, { node })
	const validCatalog = v.validate(nodeCatalogPipe, { entry: { node } })

	expect(validLeaf.valid).toBe(false)
	expect(validEntry.valid).toBe(false)
	expect(validCatalog.valid).toBe(false)
	if (validCatalog.valid) throw new Error('Expected native catalog rejection')
	expect(validCatalog.error).toBeInstanceOf(PipeError)
	for (const catalog of [
		{ pkg: { versions: { v1: { nodes: { entry: { node } } } } } },
		{ pkg: { versions: { v1: { nodes: { entry: { node: makeNode() }, unrequested: { node } } } } } },
	])
		expect(() => new InMemorySource(catalog as never)).toThrow(PipeError)
})

it('uses enumerable own string keys, native object projection, defaults, and native record materialization', async () => {
	const node = makeNode()
	const inherited = { inherited: { versions: { v1: { nodes: {} } } } }
	const catalog = Object.assign(Object.create(inherited), {
		' ': {
			versions: {
				v1: {
					nodes: {
						entry: { node, ignored: true },
					},
					ignored: true,
				},
			},
			ignored: true,
		},
	}) as Record<string, unknown>
	Object.defineProperty(catalog, 'hidden', {
		value: { versions: { v1: { nodes: {} } } },
		enumerable: false,
	})
	Object.defineProperty(catalog, Symbol('ignored'), {
		value: { versions: { v1: { nodes: {} } } },
		enumerable: true,
	})

	const source = new InMemorySource(catalog as never)
	expect(await source.listPackages()).toEqual({
		status: 'success',
		value: [{ id: ' ', description: '', defaultVersion: 'v1' }],
	})
	expect(await source.getPackage('inherited')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.getPackage('hidden')).toEqual({ status: 'not-found', target: 'package' })
	expect(await source.listNodes(' ', 'v1')).toEqual({
		status: 'success',
		value: [{ name: 'entry', description: '' }],
	})
	expect(await source.getNode(' ', 'v1', 'entry')).toMatchObject({ status: 'success', value: node })

	const protoKeyCatalog: Record<string, unknown> = {}
	Object.defineProperty(protoKeyCatalog, '__proto__', {
		value: { versions: { v1: { nodes: {} } } },
		enumerable: true,
	})
	const protoKeySource = new InMemorySource(protoKeyCatalog as never)
	expect(await protoKeySource.listPackages()).toEqual({ status: 'success', value: [] })
	expect(await protoKeySource.getPackage('__proto__')).toEqual({ status: 'not-found', target: 'package' })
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
})

it('uses native Node instance admission without executing Nodes during acquisition', async () => {
	const admittedNodes: unknown[] = [{ constructor: Node }, Object.create(Node.prototype)]
	const source = new InMemorySource({
		pkg: {
			versions: {
				v1: { nodes: Object.fromEntries(admittedNodes.map((node, index) => [`node-${index}`, { node }])) },
			},
		},
	} as never)

	for (const [index, node] of admittedNodes.entries()) {
		const acquired = await source.getNode('pkg', 'v1', `node-${index}`)
		expect(acquired).toEqual({ status: 'success', value: node })
		if (acquired.status !== 'success') throw new Error('Expected native instance admission')
		expect(acquired.value).toBe(node)
	}
	const invalidCatalog = { pkg: { versions: { v1: { nodes: { invalid: { node: {} } } } } } } as never
	expect(() => new InMemorySource(invalidCatalog)).toThrow(PipeError)
})

it('preserves ordinary own constructor and toString keys without registering inherited entries', async () => {
	const node = makeNode()
	const catalog: Record<string, { versions: Record<string, { nodes: Record<string, { node: typeof node }> }> }> = {}
	const nodes: Record<string, { node: typeof node }> = {}
	for (const key of ['constructor', 'toString'])
		Object.defineProperty(nodes, key, { configurable: true, enumerable: true, value: { node } })
	const versions: Record<string, { nodes: Record<string, { node: typeof node }> }> = {}
	for (const key of ['constructor', 'toString'])
		Object.defineProperty(versions, key, { configurable: true, enumerable: true, value: { nodes } })
	const packageEntry = { versions }
	for (const key of ['constructor', 'toString'])
		Object.defineProperty(catalog, key, { configurable: true, enumerable: true, value: packageEntry })

	const source = new InMemorySource(catalog)
	expect(await source.listPackages()).toEqual({
		status: 'success',
		value: ['constructor', 'toString'].map((id) => ({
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
	const constructorVersion = await source.getVersion('constructor')
	expect(constructorVersion).toEqual({ status: 'success', value: { version: 'toString', description: '' } })
	const constructorVersions = await source.listVersions('constructor')
	expect(constructorVersions).toEqual({
		status: 'success',
		value: [
			{ version: 'constructor', description: '' },
			{ version: 'toString', description: '' },
		],
	})
	for (const nodeName of ['constructor', 'toString']) {
		const result = await source.getNode('constructor', 'toString', nodeName)
		expect(result).toEqual({ status: 'success', value: node })
		if (result.status !== 'success') throw new Error('Expected own Node key')
		expect(result.value).toBe(node)
	}
	expect(await source.getNode('constructor', 'toString', 'inheritedNode')).toEqual({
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
		output: contractSchema,
		run: () => {
			effects += 1
			return { status: 'success', value: '' }
		},
	})
	const source = new InMemorySource({
		pkg: { versions: { v1: { nodes: { entry: { node } } } } },
	})

	expect(await source.listPackages()).toMatchObject({ status: 'success' })
	expect(await source.getPackage('pkg')).toMatchObject({ status: 'success' })
	expect(await source.listVersions('pkg')).toMatchObject({ status: 'success' })
	expect(await source.getVersion('pkg')).toMatchObject({ status: 'success' })
	expect(await source.listNodes('pkg', 'v1')).toMatchObject({ status: 'success' })
	expect(await source.getNode('pkg', 'v1', 'entry')).toMatchObject({ status: 'success', value: node })
	expect(effects).toBe(0)
})
