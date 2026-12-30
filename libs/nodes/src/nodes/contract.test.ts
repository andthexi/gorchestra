import type { Schema } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'
import { expect, expectTypeOf, it, vi } from 'vitest'

import type { Source } from '../resolution/source.js'
import type { NodeReference, PinnedNodeReference } from '../types.js'
import { NodeContract } from './contract.js'

const pin: PinnedNodeReference = { source: 'local', package: 'pkg', node: 'entry', version: 'v1' }
const reference: NodeReference = { source: 'local', package: 'pkg', node: 'entry', selector: 'release' }
const createResolver = async (sources: Record<string, Source> = {}) => {
	const { NodeResolver } = await import('../resolution/resolver.js')
	return new NodeResolver({ sources })
}

it('retains supplied declarations and leaves omitted channels undefined', async () => {
	const resolver = await createResolver()
	const input: Schema<string> = s.string()
	const output: Schema<number> = s.number()
	const error: Schema<{ message: string }> = s.object({ message: s.string() })
	const contract = NodeContract.from(resolver, { input, output, error })
	expectTypeOf(contract.input).toEqualTypeOf<typeof input>()
	expectTypeOf(contract.output).toEqualTypeOf<typeof output>()
	expectTypeOf(contract.error).toEqualTypeOf<typeof error>()
	expect(contract.input).toBe(input)
	expect(contract.output).toBe(output)
	expect(contract.error).toBe(error)
	const omitted = NodeContract.from(resolver, {})
	expectTypeOf(omitted.input).toEqualTypeOf<undefined>()
	expect(omitted.input).toBeUndefined()
	expect(omitted.output).toBeUndefined()
	expect(omitted.error).toBeUndefined()
	expect('continuation' in contract).toBe(false)
})

it('builds requests with Schema descriptions, the exact pin and unchanged input', async () => {
	const resolver = await createResolver()
	const input = s.object({ text: s.string() })
	const output = s.string()
	const error = s.object({ message: s.string() })
	const contract = NodeContract.from(resolver, { input, output, error })
	const value = { text: 'raw input' }
	const request = contract.call(pin, value)
	expect(request).not.toBeInstanceOf(Promise)
	expect(request.node).toBe(pin)
	expect(request.input).toBe(value)
	expect(request.contract).toEqual({
		input: input.describe(),
		output: output.describe(),
		error: error.describe(),
	})
	expect(request.contract).not.toBe(contract)
	expect(Object.keys(request)).toEqual(['node', 'contract', 'input'])
})

it('omits undeclared contract fields and distinguishes absent input from own undefined', async () => {
	const resolver = await createResolver()
	const payloadless = NodeContract.from(resolver, {})
	expectTypeOf<Parameters<typeof payloadless.call>>().toEqualTypeOf<[node: PinnedNodeReference]>()
	const request = payloadless.call(pin)
	expect(request.contract).toEqual({})
	expect(Object.hasOwn(request, 'input')).toBe(false)
	const input = s.optional(s.in([]))
	const declared = NodeContract.from(resolver, { input })
	expectTypeOf<Parameters<typeof declared.call>>().toEqualTypeOf<[node: PinnedNodeReference, input: undefined]>()
	const explicit = declared.call(pin, undefined)
	expect(explicit.contract).toEqual({ input: input.describe() })
	expect(Object.hasOwn(explicit, 'input')).toBe(true)
	expect(explicit.input).toBeUndefined()
	const output = s.string()
	expect(NodeContract.from(resolver, { output }).call(pin).contract).toEqual({ output: output.describe() })
	const error = s.string()
	expect(NodeContract.from(resolver, { error }).call(pin).contract).toEqual({ error: error.describe() })
})

it('does not validate input or acquire code while constructing a call', async () => {
	const resolver = await createResolver()
	const input = s.object({ text: s.string() })
	const validation = vi.spyOn(input, 'validateAsync')
	const resolution = vi.spyOn(resolver, 'resolve')
	const contract = NodeContract.from(resolver, { input })
	const invalid = { text: 'input' }
	Reflect.set(invalid, 'text', 42)
	const request = contract.call(pin, invalid)
	expect(request.input).toBe(invalid)
	expect(validation).not.toHaveBeenCalled()
	expect(resolution).not.toHaveBeenCalled()
})

it('returns the resolver pin through an async Schema without acquiring or executing code', async () => {
	const { Node } = await import('./node.js')
	let executions = 0
	const node = Node.from({
		input: s.number(),
		output: s.number(),
		run: () => {
			executions += 1
			return { status: 'success', value: 42 }
		},
	})
	const getNode = vi.fn<Source['getNode']>(() => Promise.resolve({ status: 'success', value: node }))
	const resolver = await createResolver({
		local: {
			getVersion: () => Promise.resolve({ status: 'success', value: { version: 'v2', description: '' } }),
			getNode,
		},
	})
	const contract = NodeContract.from(resolver, { input: s.string(), output: s.string(), error: s.string() })
	const schema = contract.schema()
	expectTypeOf<Awaited<ReturnType<typeof schema.assertAsync>>>().toEqualTypeOf<PinnedNodeReference>()
	expectTypeOf(schema.validate).toEqualTypeOf<never>()
	expect(schema.async).toBe(true)
	const operation = schema.validateAsync(reference)
	expect(operation).toBeInstanceOf(Promise)
	expect(await operation).toEqual({ valid: true, value: { ...pin, version: 'v2' } })
	expect(getNode).not.toHaveBeenCalled()
	expect(executions).toBe(0)
})

it('maps resolver validation messages to the reference root before provider calls', async () => {
	const getVersion = vi.fn<Source['getVersion']>(() => Promise.resolve({ status: 'not-found', target: 'package' }))
	const resolver = await createResolver({
		local: { getVersion, getNode: () => Promise.resolve({ status: 'not-found', target: 'node' }) },
	})
	const invalid: NodeReference = { ...reference, source: '' }
	const resolved = await resolver.resolve(invalid)
	if (resolved.status !== 'failure' || resolved.error.code !== 'validation')
		throw new Error('Expected resolver validation failure')
	const result = await NodeContract.from(resolver, {}).schema().validateAsync(invalid)
	if (result.valid) throw new Error('Expected reference rejection')
	expect(result.error.errors).toEqual([
		{ path: [], messages: resolved.error.errors.flatMap(({ messages }) => messages) },
	])
	expect(getVersion).not.toHaveBeenCalled()
})

it('maps missing references and acquisition errors to ordinary Schema failures', async () => {
	const resolver = await createResolver({
		local: {
			getVersion: () => Promise.resolve({ status: 'failure', error: 'selection unavailable' }),
			getNode: () => Promise.resolve({ status: 'not-found', target: 'node' }),
		},
	})
	const schema = NodeContract.from(resolver, {}).schema()
	const missing = await schema.validateAsync({ ...reference, source: 'missing' })
	if (missing.valid) throw new Error('Expected missing Source')
	expect(missing.error.errors).toEqual([{ path: [], messages: ['Node reference source not found'] }])
	const failed = await schema.validateAsync(reference)
	if (failed.valid) throw new Error('Expected acquisition failure')
	expect(failed.error.errors).toEqual([{ path: [], messages: ['selection unavailable'] }])
})

it('propagates unexpected resolver exceptions unchanged', async () => {
	const resolver = await createResolver()
	const expected = new Error('reference accessor failed')
	const value = Object.defineProperty({ package: 'pkg', node: 'entry' }, 'source', {
		enumerable: true,
		get: () => {
			throw expected
		},
	})
	await expect(NodeContract.from(resolver, {}).schema().validateAsync(value)).rejects.toBe(expected)
})

it('retains containing object/list paths and sibling diagnostics', async () => {
	const resolver = await createResolver()
	const contract = NodeContract.from(resolver, {})
	const schema = s.object({ tools: s.list(contract.schema()), label: s.string() })
	const result = await schema.validateAsync({ tools: [reference], label: 42 })
	if (result.valid) throw new Error('Expected nested reference rejection')
	expect(result.error.errors).toEqual([
		{ path: ['tools', 0], messages: ['Node reference source not found'] },
		{ path: ['label'], messages: ['is not a string'] },
	])
})
