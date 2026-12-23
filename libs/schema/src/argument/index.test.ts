import { PipeError } from 'valleyed'
import { expect, it } from 'vitest'

import { Argument } from './index.js'

it('describes primitive and recursive argument descriptors', () => {
	expect('description' in Argument.string()).toBe(false)
	expect(
		[
			Argument.string({ label: 'Text' }),
			Argument.number(),
			Argument.boolean(),
			Argument.schema(),
			Argument.optional(Argument.list(Argument.string())),
			Argument.record(Argument.number()),
		].map((argument) => argument.describe()),
	).toEqual([
		{ type: 'string', label: 'Text' },
		{ type: 'number' },
		{ type: 'boolean' },
		{ type: 'schema' },
		{ type: 'optional', argument: { type: 'list', argument: { type: 'string' } } },
		{ type: 'record', argument: { type: 'number' } },
	])
})

it('allows optional list members and rejects invalid metadata', () => {
	expect(Argument.list(Argument.optional(Argument.string())).describe()).toEqual({
		type: 'list',
		argument: { type: 'optional', argument: { type: 'string' } },
	})
	expect(() => Argument.number({ label: 3 } as never)).toThrow(PipeError)
})
