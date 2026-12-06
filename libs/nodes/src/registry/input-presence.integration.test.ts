import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import { Binding, Node, Registry } from '@gorchestra/nodes'

import { nodeDefinition } from '../node'
import { sequence, success, validation } from './sequence-fixture'

it('retains omitted AST input as absence and declared boolean schemas as input capabilities', async () => {
	const registry = new Registry({ backends: [] })
	const ast = sequence()
	const absent = success(await registry.resolve(ast))
	expect(absent.ast).toEqual(ast)
	expect(nodeDefinition(absent.node).input).toBeUndefined()
	for (const input of [true, false]) {
		const declared = success(await registry.resolve({ ...ast, input }))
		expect(nodeDefinition(declared.node).input?.schema).toBe(input)
		expect(declared.ast).toEqual({ ...ast, input })
	}
})

it('qualifies referenced child Binding presence from actual Nodes without running validators or authors', async () => {
	const run = vi.fn(() => ({ status: 'success' as const, value: true }))
	const NoInput = Node.from({ output: v.boolean(), run })
	const Input = Node.from({ input: v.string(), output: v.boolean(), run })
	const inputValidator = vi.spyOn(nodeDefinition(Input).input, 'validate')
	const registry = new Registry({
		backends: [{ load: () => ({ status: 'success', version: 'v1', exports: { NoInput, Input } }) }],
	})
	for (const [name, required] of [
		['NoInput', false],
		['Input', true],
	] as const) {
		const root = { ...sequence(), definitions: { Child: { type: 'reference', module: 'work', export: name } } }
		const validStep = {
			id: 'work',
			type: 'Child',
			...(required ? { input: { bind: 'literal', value: null } } : {}),
		}
		const valid = success(await registry.resolve({ ...root, steps: [validStep] }))
		expect(nodeDefinition(valid.node).steps[0]?.node).toBe(required ? Input : NoInput)
		const invalidStep = {
			id: 'work',
			type: 'Child',
			...(required ? {} : { input: { bind: 'literal', value: null } }),
		}
		expect(
			validation(await registry.resolve({ ...root, steps: [invalidStep] })).map((error) => error.path),
		).toContain('steps.0.input')
	}
	expect(inputValidator).not.toHaveBeenCalled()
	expect(run).not.toHaveBeenCalled()
})

it('qualifies nested and unused local sequences in the complete root namespace', async () => {
	const registry = new Registry({ backends: [] })
	const root = {
		...sequence(),
		definitions: {
			Leaf: sequence(),
			Declared: { ...sequence(), input: true },
			Nested: { ...sequence(), steps: [{ id: 'leaf', type: 'Leaf' }] },
		},
		steps: [{ id: 'nested', type: 'Nested' }],
	}
	const valid = success(await registry.resolve(root))
	expect(valid.ast).toEqual(root)
	expect(nodeDefinition(valid.node).input).toBeUndefined()
	for (const [type, supplied] of [
		['Leaf', true],
		['Declared', false],
	] as const) {
		const Unused = {
			...sequence(),
			steps: [{ id: 'bad', type, ...(supplied ? { input: { bind: 'literal', value: null } } : {}) }],
		}
		expect(
			validation(await registry.resolve({ ...root, definitions: { ...root.definitions, Unused } })).map(
				(error) => error.path,
			),
		).toContain('definitions.Unused.steps.0.input')
	}
})

it('requires Binding presence for boolean true and false child schemas without evaluating payloads', async () => {
	const registry = new Registry({ backends: [] })
	for (const input of [true, false]) {
		const root = { ...sequence(), definitions: { Child: { ...sequence(), input } } }
		expect(
			validation(await registry.resolve({ ...root, steps: [{ id: 'work', type: 'Child' }] })).map(
				(error) => error.path,
			),
		).toContain('steps.0.input')
		const supplied = { ...root, steps: [{ id: 'work', type: 'Child', input: { bind: 'literal', value: null } }] }
		expect(success(await registry.resolve(supplied)).ast).toEqual(supplied)
	}
})

it('rejects supplied undefined fields before optional shape parsing can erase presence', async () => {
	const registry = new Registry({ backends: [] })
	const root = { ...sequence(), definitions: { Child: sequence() } }
	for (const [ast, path] of [
		[{ ...root, input: undefined }, 'input'],
		[{ ...root, definitions: { Child: { ...sequence(), input: undefined } } }, 'definitions.Child.input'],
		[{ ...root, steps: [{ id: 'work', type: 'Child', input: undefined }] }, 'steps.0.input'],
		[
			{
				...root,
				definitions: {
					...root.definitions,
					Unused: { ...sequence(), steps: [{ id: 'work', type: 'Child', input: undefined }] },
				},
			},
			'definitions.Unused.steps.0.input',
		],
	] as const) {
		expect(validation(await registry.resolve(ast)).map((error) => error.path)).toContain(path)
	}
	const omittedAfterJSON = JSON.stringify({
		...root,
		input: undefined,
		steps: [{ id: 'work', type: 'Child', input: undefined }],
	})
	expect(nodeDefinition(success(await registry.resolve(omittedAfterJSON)).node).input).toBeUndefined()
	for (const ast of [
		{ ...root, input: null },
		{ ...root, steps: [{ id: 'work', type: 'Child', input: null }] },
	])
		expect(validation(await registry.resolve(ast))).not.toEqual([])
})

it('retains prepared exact references and validates unused referenced capability without cache changes', async () => {
	const NoInput = Node.sequence({ output: v.boolean(), returns: Binding.literal(true) })
	const load = vi.fn(() => ({ status: 'success' as const, version: 'v1', exports: { NoInput } }))
	const registry = new Registry({ backends: [{ load }] })
	const ast = {
		...sequence(),
		definitions: {
			Child: { type: 'reference', module: 'work', export: 'NoInput', version: 'v1' },
			Unused: { ...sequence(), steps: [{ id: 'work', type: 'Child', input: { bind: 'literal', value: null } }] },
		},
	}
	expect(validation(await registry.resolve(ast)).map((error) => error.path)).toContain(
		'definitions.Unused.steps.0.input',
	)
	const valid = {
		...ast,
		definitions: { ...ast.definitions, Unused: { ...sequence(), steps: [{ id: 'work', type: 'Child' }] } },
	}
	const resolved = success(await registry.resolve(valid))
	expect(resolved.ast).toEqual(valid)
	const nested = nodeDefinition(resolved.node)
	expect(nested.steps).toEqual([])
	expect(load).toHaveBeenCalledTimes(1)
	const reference = success(
		await registry.resolve({ type: 'reference', module: 'work', export: 'NoInput', version: 'v1' }),
	)
	expect(reference.node).toBe(NoInput)
	expect(nodeDefinition(reference.node).input).toBeUndefined()
	expect(load).toHaveBeenCalledTimes(1)
})

it('collects all local presence errors and compiles invalid unused contracts before exposing a Node', async () => {
	const registry = new Registry({ backends: [] })
	const ast = {
		...sequence(),
		definitions: {
			Absent: sequence(),
			Present: { ...sequence(), input: false },
			Invalid: { ...sequence(), input: { type: 'string', minLenght: 1 } },
		},
		steps: [
			{ id: 'absent', type: 'Absent', input: { bind: 'literal', value: null } },
			{ id: 'present', type: 'Present' },
		],
	}
	const errors = validation(await registry.resolve(ast))
	expect(errors.map((error) => error.path)).toEqual(['definitions.Invalid.input', 'steps.0.input', 'steps.1.input'])
	const load = vi.fn(() => ({ status: 'not-found' as const }))
	const rawRegistry = new Registry({ backends: [{ load }] })
	expect(
		validation(
			await rawRegistry.resolve({
				...sequence(),
				input: undefined,
				definitions: { Ref: { type: 'reference', module: 'work', export: 'Node' } },
			}),
		).map((error) => error.path),
	).toContain('input')
	expect(load).not.toHaveBeenCalled()
})
