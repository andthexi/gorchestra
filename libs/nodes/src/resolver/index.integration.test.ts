import { v } from 'valleyed'
import { expect, it } from 'vitest'

import { Node, NodeResolver, Source } from '@gorchestra/nodes'
import type { SourceLoadResult, SourceResolveResult } from '@gorchestra/nodes'

it('resolves a Package Node, runs and processes it, then reloads its pinned identity', async () => {
	let selections = 0
	let loads = 0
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
		resolve(packageId: string, selector?: string): SourceResolveResult {
			expect(packageId).toBe('greetings')
			expect(selector).toBe('stable')
			selections += 1
			return { status: 'success', version: '1.2.3' }
		}
		load(packageId: string, version: string): SourceLoadResult {
			expect(packageId).toBe('greetings')
			expect(version).toBe('1.2.3')
			loads += 1
			return { status: 'success', package: { version, nodes: { greet: greeting } } }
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
		reference: { source: 'local', package: 'greetings', node: 'greet', version: '1.2.3' },
	})
	if (resolved.status !== 'success') throw new Error('Expected selected Node')
	expect(selections).toBe(1)
	expect(loads).toBe(1)
	expect(executions).toBe(0)

	const prepared = resolved.node.prepare({ getInput: () => '  world  ' })
	expect(prepared).toEqual({ status: 'success', input: 'world' })
	if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected prepared input')

	const raw = await resolved.node.run({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'start' }),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	})
	expect(raw).toEqual({ status: 'success', value: 'hello world' })
	expect(executions).toBe(1)

	const processed = resolved.node.process({ getOutput: () => raw })
	expect(processed).toEqual({ status: 'success', value: 'HELLO WORLD' })
	expect(resolved.node.process({ getOutput: () => raw })).toEqual(processed)
	expect(executions).toBe(1)

	const loaded = await resolver.load(resolved.reference)
	expect(loaded).toEqual({ status: 'success', node: greeting })
	expect(loaded.status === 'success' && loaded.node).toBe(greeting)
	expect(selections).toBe(1)
	expect(loads).toBe(1)
})

it('acquires a valid Package without running Nodes and does not replace a cached Node', async () => {
	let nodeEffects = 0
	let loadEffects = 0
	const node = Node.from({
		output: v.string(),
		run: () => {
			nodeEffects += 1
			return { status: 'success', value: 'unused' }
		},
	})
	const replacement = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'replacement' }) })
	const exports = { entry: node }
	class LocalSource extends Source {
		resolve() {
			return { status: 'success', version: 'v1' } as const
		}
		load(_packageId: string, version: string): SourceLoadResult {
			loadEffects += 1
			return { status: 'success', package: { version, nodes: exports } }
		}
	}
	const source = new LocalSource()
	const resolver = new NodeResolver({ sources: { local: source } })

	const missing = await resolver.resolve({ source: 'local', package: 'example', node: 'missing' })
	expect(missing).toEqual({ status: 'failure', error: { code: 'not-found', target: 'node' } })
	expect(nodeEffects).toBe(0)
	expect(loadEffects).toBe(1)
	exports.entry = replacement

	const selected = await resolver.load({ source: 'local', package: 'example', node: 'entry', version: 'v1' })
	expect(selected).toEqual({ status: 'success', node })
	expect(nodeEffects).toBe(0)
	expect(loadEffects).toBe(1)
})
