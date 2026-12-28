import { language, s } from '@gorchestra/schema-language'
import { expect, it, vi } from 'vitest'

import { Node } from './index.js'

it('passes host-decoded codec data into Node boundaries without implicit serialization', async () => {
	const node = Node.from({ run: () => ({ status: 'success' }) })
	const stored = language.encode({ status: 'success', value: undefined }, 'devalue')
	const decoded = language.decode(stored)
	const result = await node.settle(decoded)
	expect(result).toEqual({ status: 'success', value: undefined })
	expect(Object.hasOwn(result, 'value')).toBe(true)
	const hostNode: Node = node
	expect(await hostNode.prepare(language.decode(language.encode(undefined, 'devalue')))).toEqual({
		status: 'success',
		input: undefined,
	})
	const output = s.object({ name: s.string() })
	const validation = vi.spyOn(output, 'validateAsync')
	const objectNode = Node.from({
		output,
		run: () => ({ status: 'success', value: { name: 'Ada' } }),
	})
	const richer = language.decode(
		language.encode({ status: 'success', value: { name: 'Ada', extra: 12n } }, 'devalue'),
	)
	const settled = await objectNode.settle(richer)
	const call = validation.mock.results[0]
	if (call?.type !== 'return') throw new Error('Expected validation return')
	const native = await call.value
	if (!native.valid || settled.status !== 'success') throw new Error('Expected successful settlement')
	expect(settled.value).toBe(native.value)
	expect(validation).toHaveBeenCalledExactlyOnceWith({ name: 'Ada', extra: 12n })
})
