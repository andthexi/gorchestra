import { language, s } from '@gorchestra/schema-language'
import { expect, it } from 'vitest'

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
	const objectNode = Node.from({
		output: s.object({ name: s.string() }),
		run: () => ({ status: 'success', value: { name: 'Ada' } }),
	})
	const richer = language.decode(
		language.encode({ status: 'success', value: { name: 'Ada', extra: 12n } }, 'devalue'),
	)
	expect(await objectNode.settle(richer)).toEqual({ status: 'success', value: { name: 'Ada', extra: 12n } })
})
