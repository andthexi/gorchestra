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

it('rejects optional list members and preserves metadata descriptors', () => {
	expect(() => {
		Reflect.apply(Argument.list.bind(Argument), Argument, [Argument.optional(Argument.string())])
	}).toThrow(PipeError)
	expect(Argument.number({ label: 3 } as never).describe()).toEqual({ type: 'number', label: 3 })
})
