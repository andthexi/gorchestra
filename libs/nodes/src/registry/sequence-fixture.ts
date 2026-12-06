import { PipeError } from 'valleyed'
import { expect } from 'vitest'

import { type NodeAST, type Registry } from '@gorchestra/nodes'

import { nodeDefinition, type AnyNode } from '../node'

export function declaredInput(node: AnyNode) {
	const definition = nodeDefinition(node)
	if (definition.input === undefined) throw new Error('Expected declared input contract')
	return definition.input
}

export function sequence(): Omit<Extract<NodeAST, { type: 'sequence' }>, 'definitions'> {
	return { type: 'sequence', output: { type: 'boolean' }, returns: { bind: 'literal', value: true } }
}

export function validation(result: Awaited<ReturnType<Registry['resolve']>>) {
	if (result.status !== 'failure' || result.error.code !== 'validation')
		throw new Error('Expected native validation', { cause: result })
	expect(result.error.pipeError).toBeInstanceOf(PipeError)
	return result.error.pipeError.messages
}

export function success(result: Awaited<ReturnType<Registry['resolve']>>) {
	if (result.status !== 'success') throw new Error('Expected construction success', { cause: result })
	return result
}
