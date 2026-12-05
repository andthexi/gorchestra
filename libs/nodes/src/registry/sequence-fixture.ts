import { PipeError } from 'valleyed'
import { expect } from 'vitest'

import { type NodeAST, type Registry } from '@gorchestra/nodes'

export function sequence(): Omit<Extract<NodeAST, { type: 'sequence' }>, 'definitions'> {
	return { type: 'sequence', output: { type: 'boolean' }, returns: { bind: 'literal', value: true } }
}

export function validation(result: Awaited<ReturnType<Registry['resolve']>>) {
	if (result.status !== 'failure' || result.error.code !== 'validation') throw new Error('Expected native validation')
	expect(result.error.pipeError).toBeInstanceOf(PipeError)
	return result.error.pipeError.messages
}

export function success(result: Awaited<ReturnType<Registry['resolve']>>) {
	if (result.status !== 'success') throw new Error('Expected construction success', { cause: result })
	return result
}
