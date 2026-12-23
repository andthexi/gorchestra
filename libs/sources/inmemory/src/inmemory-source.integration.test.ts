import { Node, NodeResolver } from '@gorchestra/nodes'
import { language } from '@gorchestra/schema-language'
import { expect, it } from 'vitest'

import { InMemorySource } from './index.js'

const contractSchema = language.compile().string()

it('selects and acquires public catalog Nodes at an opaque pin without authored execution', async () => {
	let effects = 0
	const greeting = Node.from({
		output: contractSchema,
		run: () => {
			effects += 1
			return { status: 'success', value: '' }
		},
	})
	const source = new InMemorySource({
		greetings: {
			description: 'Greeting Nodes',
			versions: {
				'opaque/release/1': { nodes: { greet: { description: 'Greets once', node: greeting } } },
				'opaque/release/2': { nodes: { greet: { node: greeting } } },
			},
		},
	})
	const resolver = new NodeResolver({ sources: { local: source } })

	expect(await source.listPackages()).toEqual({
		status: 'success',
		value: [{ id: 'greetings', description: 'Greeting Nodes', defaultVersion: 'opaque/release/2' }],
	})
	expect(await source.getVersion('greetings')).toEqual({
		status: 'success',
		value: { version: 'opaque/release/2', description: '' },
	})
	expect(await source.getVersion('greetings', 'opaque/release/1')).toEqual({
		status: 'success',
		value: { version: 'opaque/release/1', description: '' },
	})
	expect(await source.getVersion('greetings', 'stable')).toEqual({ status: 'not-found', target: 'version' })
	expect(await source.listNodes('greetings', 'opaque/release/1')).toEqual({
		status: 'success',
		value: [{ name: 'greet', description: 'Greets once' }],
	})
	expect(await source.getNode('greetings', 'opaque/release/1', 'greet')).toEqual({
		status: 'success',
		value: greeting,
	})
	expect(effects).toBe(0)

	const resolved = await resolver.resolve({
		source: 'local',
		package: 'greetings',
		node: 'greet',
		selector: 'opaque/release/1',
	})
	expect(resolved).toEqual({
		status: 'success',
		node: greeting,
		reference: { source: 'local', package: 'greetings', node: 'greet', version: 'opaque/release/1' },
	})
	if (resolved.status !== 'success') throw new Error('Expected resolved Node')
	expect(resolved.node).toBe(greeting)
	expect(effects).toBe(0)

	const loaded = await resolver.load(resolved.reference)
	expect(loaded).toEqual({ status: 'success', node: greeting })
	if (loaded.status !== 'success') throw new Error('Expected pinned Node')
	expect(loaded.node).toBe(greeting)
	expect(effects).toBe(0)
})
