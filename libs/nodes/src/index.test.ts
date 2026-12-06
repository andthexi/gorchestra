import { v } from 'valleyed'
import { describe, expect, it } from 'vitest'

import { Node } from '@gorchestra/nodes'

describe('@gorchestra/nodes entry', () => {
	it('constructs from the package entry without invoking authored code', () => {
		let executions = 0
		const node = Node.from({
			input: v.string(),
			output: v.boolean(),
			run: () => {
				executions += 1
				return { status: 'success', value: true }
			},
			unrelated: 'accepted',
		})
		expect(node).toBeInstanceOf(Node)
		expect(executions).toBe(0)
	})
})
