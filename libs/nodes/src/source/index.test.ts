import { s } from '@gorchestra/schema-language'
import { v } from 'valleyed'
import { expect, it } from 'vitest'

import { Node } from '../node/index.js'
import {
	getNodeResultPipe,
	getPackageResultPipe,
	getVersionResultPipe,
	listNodesResultPipe,
	listPackagesResultPipe,
	listVersionsResultPipe,
} from './shared.js'

function isValid<PipeType extends Parameters<typeof v.validate>[0]>(pipe: PipeType, value: unknown): boolean {
	return v.validate(pipe, value).valid
}

it('validates success results with nonblank untrimmed identities and empty descriptions', () => {
	expect(
		v.validate(listPackagesResultPipe, {
			status: 'success',
			value: [{ id: ' pkg ', description: '', defaultVersion: ' v1 ' }],
		}),
	).toMatchObject({ valid: true })
	expect(
		v.validate(getPackageResultPipe, {
			status: 'success',
			value: { id: ' pkg ', description: '', defaultVersion: ' v1 ' },
		}),
	).toMatchObject({ valid: true })
	expect(
		v.validate(listVersionsResultPipe, {
			status: 'success',
			value: [{ version: ' v1 ', description: '' }],
		}),
	).toMatchObject({ valid: true })
	expect(
		v.validate(getVersionResultPipe, {
			status: 'success',
			value: { version: ' v1 ', description: '' },
		}),
	).toMatchObject({ valid: true })
	expect(
		v.validate(listNodesResultPipe, {
			status: 'success',
			value: [{ name: ' entry ', description: '' }],
		}),
	).toMatchObject({ valid: true })
	expect(
		v.validate(getNodeResultPipe, {
			status: 'success',
			value: Node.from({
				output: s.object({ value: s.number() }),
				run: () => ({ status: 'success', value: { value: 1 } }),
			}),
		}),
	).toMatchObject({ valid: true })
})

it('accepts only operation-specific absence targets and preserves failure strings', () => {
	const validResults = [
		[listPackagesResultPipe, { status: 'failure', error: '' }],
		[getPackageResultPipe, { status: 'not-found', target: 'package' }],
		[listVersionsResultPipe, { status: 'not-found', target: 'package' }],
		[getVersionResultPipe, { status: 'not-found', target: 'package' }],
		[getVersionResultPipe, { status: 'not-found', target: 'version' }],
		[listNodesResultPipe, { status: 'not-found', target: 'package' }],
		[listNodesResultPipe, { status: 'not-found', target: 'version' }],
		[getNodeResultPipe, { status: 'not-found', target: 'package' }],
		[getNodeResultPipe, { status: 'not-found', target: 'version' }],
		[getNodeResultPipe, { status: 'not-found', target: 'node' }],
	] as const
	for (const [pipe, result] of validResults) expect(isValid(pipe, result)).toBe(true)

	const invalidResults = [
		[listPackagesResultPipe, { status: 'not-found', target: 'package' }],
		[getPackageResultPipe, { status: 'not-found', target: 'version' }],
		[listVersionsResultPipe, { status: 'not-found', target: 'node' }],
		[getVersionResultPipe, { status: 'not-found', target: 'node' }],
		[listNodesResultPipe, { status: 'not-found', target: 'node' }],
		[getNodeResultPipe, { status: 'not-found', target: 'source' }],
	] as const
	for (const [pipe, result] of invalidResults) expect(isValid(pipe, result)).toBe(false)

	const failure = { status: 'failure', error: 'provider unavailable' }
	expect(v.validate(getNodeResultPipe, failure)).toEqual({ valid: true, value: failure })
})

it('rejects malformed metadata, unsupported results, and extra own keys', () => {
	const malformedResults: [Parameters<typeof v.validate>[0], unknown][] = [
		[listPackagesResultPipe, { status: 'success', value: [{ id: ' ', description: '', defaultVersion: 'v1' }] }],
		[listPackagesResultPipe, { status: 'success', value: [{ id: 'pkg', defaultVersion: 'v1' }] }],
		[
			getPackageResultPipe,
			{ status: 'success', value: { id: 'pkg', description: '', defaultVersion: 'v1', extra: true } },
		],
		[listVersionsResultPipe, { status: 'success', value: [{ version: '', description: '' }] }],
		[getVersionResultPipe, { status: 'success', value: { version: 'v1' } }],
		[listNodesResultPipe, { status: 'success', value: [{ name: 'entry', description: 1 }] }],
		[
			getPackageResultPipe,
			{ status: 'success', value: { id: 'pkg', description: '', defaultVersion: 'v1' }, extra: true },
		],
		[getVersionResultPipe, { status: 'not-found', target: 'package', extra: true }],
		[listNodesResultPipe, { status: 'future', value: [] }],
		[listPackagesResultPipe, { status: 'success', value: [], extra: true }],
	]
	for (const [pipe, result] of malformedResults) expect(v.validate(pipe, result).valid).toBe(false)
})

it('accepts native Node instances in successful getNode results and rejects malformed values', () => {
	const node = Node.from({
		output: s.object({ value: s.number() }),
		run: () => ({ status: 'success', value: { value: 1 } }),
	})
	const accepted = v.validate(getNodeResultPipe, { status: 'success', value: node })
	if (!accepted.valid) throw new Error(JSON.stringify(accepted.error.messages))
	if (accepted.value.status !== 'success') throw new Error('Expected Node success result')
	expect(accepted.value.value).toBe(node)

	for (const value of [{}, () => undefined]) {
		expect(v.validate(getNodeResultPipe, { status: 'success', value }).valid).toBe(false)
	}
})

it('accepts Valleyed-native constructor and prototype values without invoking Node behavior', () => {
	const acceptedValues = [{ constructor: Node }, Object.create(Node.prototype) as unknown]
	for (const value of acceptedValues) {
		const result = v.validate(getNodeResultPipe, { status: 'success', value })
		if (!result.valid) throw new Error(JSON.stringify(result.error.messages))
		if (result.value.status !== 'success') throw new Error('Expected native Node success result')
		expect(result.value.value).toBe(value)
	}
})
