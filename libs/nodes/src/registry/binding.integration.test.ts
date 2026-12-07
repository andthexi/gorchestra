import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import { Binding, Node, Registry, type NodeAST, type BindingAST } from '@gorchestra/nodes'

import { bindingFromAST, evaluateBinding } from '../binding'
import { nodeDefinition } from '../node'

it('qualifies all recursive root/local/unused selectors against exact resolved capabilities without evaluation', async () => {
	const noInput = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'Done' }) })
	const declared = Node.from({
		input: v.string(),
		output: v.string(),
		run: (_ctx, i) => ({ status: 'success', value: i.input }),
	})
	let loads = 0
	const registry = new Registry({
		backends: [
			{
				load: () => {
					loads += 1
					return { status: 'success', version: 'v1', exports: { NoInput: noInput, Declared: declared } }
				},
			},
		],
	})
	const ast: Extract<NodeAST, { type: 'sequence' }> = {
		type: 'sequence',
		input: { type: 'string' },
		output: true,
		definitions: {
			NoInput: { type: 'reference', module: 'work', export: 'NoInput', version: 'v1' },
			Declared: { type: 'reference', module: 'work', export: 'Declared', version: 'v1' },
			Unused: { type: 'sequence', input: true, output: true, returns: { bind: 'input' } },
		},
		steps: [
			{ id: 'first', type: 'NoInput' },
			{ id: 'second', type: 'Declared', input: { bind: 'input' } },
		],
		returns: {
			bind: 'object',
			fields: {
				output: { bind: 'step', step: 'first', channel: 'output' },
				input: { bind: 'step', step: 'second', channel: 'input' },
				literal: { bind: 'literal', value: { bind: 'custom' } },
				array: { bind: 'array', items: [{ bind: 'input', path: [] }] },
			},
		},
	}
	const spy = vi.spyOn(nodeDefinition(declared).input, 'validate')
	const evaluationSpy = vi.spyOn(await import('../binding'), 'evaluateBinding')
	try {
		const result = await registry.resolve(JSON.stringify(ast))
		expect(result.status).toBe('success')
		if (result.status !== 'success') throw new Error('Expected prepared AST')
		expect(result.ast).toEqual(ast)
		expect(nodeDefinition(result.node).steps[0]?.node).toBe(noInput)
		expect(spy).not.toHaveBeenCalled()
		expect(evaluationSpy).not.toHaveBeenCalled()
		expect(loads).toBe(1)
	} finally {
		vi.restoreAllMocks()
	}
	for (const [returns, path] of [
		[{ bind: 'step', step: 'first', channel: 'input' }, 'returns.channel'],
		[{ bind: 'step', step: 'future', channel: 'output' }, 'returns.step'],
		[
			{
				bind: 'object',
				fields: { value: { bind: 'array', items: [{ bind: 'step', step: 'missing', channel: 'output' }] } },
			},
			'returns.fields.value.items.0.step',
		],
	] as const) {
		const result = await registry.resolve({ ...ast, returns })
		if (result.status !== 'failure' || result.error.code !== 'validation')
			throw new Error('Expected validation failure')
		expect(result.error.pipeError.messages.map((message) => message.path)).toContain(path)
	}
	const future = await registry.resolve({
		...ast,
		steps: [{ id: 'second', type: 'Declared', input: { bind: 'step', step: 'second', channel: 'output' } }],
	})
	if (future.status !== 'failure' || future.error.code !== 'validation') throw new Error('Expected future failure')
	expect(future.error.pipeError.messages.map((message) => message.path)).toContain('steps.0.input.step')
	const unused = await registry.resolve({
		...ast,
		definitions: { ...ast.definitions, Unused: { type: 'sequence', output: true, returns: { bind: 'input' } } },
	})
	if (unused.status !== 'failure' || unused.error.code !== 'validation') throw new Error('Expected unused validation')
	expect(unused.error.pipeError.messages.map((message) => message.path)).toContain('definitions.Unused.returns')
})

it('reconstructs every built-in without evaluating it and preserves opaque literal and own object keys', () => {
	const ast: BindingAST = {
		bind: 'object',
		fields: {
			['__proto__']: { bind: 'literal', value: 'Own' },
			input: { bind: 'input', path: ['title'] },
			step: { bind: 'step', step: 'prior', channel: 'output', path: [-1] },
			array: { bind: 'array', items: [{ bind: 'literal', value: { bind: 'input' } }] },
		},
	}
	const binding = bindingFromAST(ast)
	expect(binding).toBeInstanceOf(Binding)
	expect(
		evaluateBinding(binding, { input: { title: 'Draft' }, steps: { prior: { output: ['first', 'last'] } } }),
	).toEqual({ ['__proto__']: 'Own', input: 'Draft', step: 'last', array: [{ bind: 'input' }] })
})

it('keeps recursive no-input/current-step qualification strict for all unused local definitions', async () => {
	const registry = new Registry({ backends: [] })
	for (const returns of [
		{ bind: 'input' },
		{ bind: 'object', fields: { nested: { bind: 'array', items: [{ bind: 'input' }] } } },
		{ bind: 'step', step: 'missing', channel: 'output' },
	] as const) {
		const result = await registry.resolve({
			type: 'sequence',
			output: true,
			returns: { bind: 'literal', value: null },
			definitions: { Unused: { type: 'sequence', output: true, returns } },
		})
		if (result.status !== 'failure' || result.error.code !== 'validation')
			throw new Error('Expected unused validation')
		expect(
			result.error.pipeError.messages.every(
				(message) => typeof message.path === 'string' && message.path.startsWith('definitions.Unused.returns'),
			),
		).toBe(true)
	}
	for (const binding of [
		{ bind: 'input', path: undefined },
		{ bind: 'array', items: [null] },
		{ bind: 'step', step: 'x', channel: 'bad' },
		{ bind: 'literal', value: true, extra: true },
	]) {
		const result = await registry.resolve({ type: 'sequence', input: true, output: true, returns: binding })
		expect(result.status).toBe('failure')
	}
})
