import type { TypeAuthoring } from '@gorchestra/schema'
import { Guarantee, Type } from '@gorchestra/schema'

import { objectType } from './object.js'
import { optionalType } from './optional.js'
import { stringType } from './string/index.js'

export type NodeReference = {
	source: string
	package: string
	node: string
	selector?: string | undefined
	version?: never
}

export type PinnedNodeReference = {
	source: string
	package: string
	node: string
	version: string
	selector?: never
}

const nonblankStringSchema = stringType.use('string')().min(1)
const object = objectType.use('object')
const nodeReferenceSchema = object({
	source: nonblankStringSchema,
	package: nonblankStringSchema,
	node: nonblankStringSchema,
	selector: optionalType.use('optional')(nonblankStringSchema),
})
const pinnedNodeReferenceSchema = object({
	source: nonblankStringSchema,
	package: nonblankStringSchema,
	node: nonblankStringSchema,
	version: nonblankStringSchema,
})

export const nodeType = Type.from<TypeAuthoring<NodeReference | PinnedNodeReference, [], false, Record<never, never>>>({
	label: 'Node reference',
	async: false,
	arguments: [],
	guarantee: Guarantee.none(),
	compile: () => (value, ctx) =>
		ctx.run<NodeReference | PinnedNodeReference, false>(
			value !== null && typeof value === 'object' && Object.hasOwn(value, 'version')
				? pinnedNodeReferenceSchema
				: nodeReferenceSchema,
			value,
		),
})

export const pinnedNodeType = Type.from<TypeAuthoring<PinnedNodeReference, [], false, Record<never, never>>>({
	label: 'Pinned Node reference',
	async: false,
	arguments: [],
	guarantee: Guarantee.none(),
	compile: () => (value, ctx) => ctx.run(pinnedNodeReferenceSchema, value),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
	const nodeReferenceOrPinnedSchema = nodeType.use('node')()
	const reference = { source: 'local', package: 'pkg', node: 'entry' }

	it('delegates free references to their Schema and preserves its projection', () => {
		const raw = { ...reference, selector: 'release', extra: true }
		expect(nodeReferenceOrPinnedSchema.validate(raw)).toStrictEqual(nodeReferenceSchema.validate(raw))
		expect(nodeReferenceOrPinnedSchema.assert(raw)).toStrictEqual({ ...reference, selector: 'release' })
		expect(raw.extra).toBe(true)
	})

	it('selects the pinned Schema before projection can discard version', async () => {
		const raw = { ...reference, version: 'v1', extra: true }
		expect(nodeReferenceOrPinnedSchema.validate(raw)).toStrictEqual(pinnedNodeReferenceSchema.validate(raw))
		expect(await nodeReferenceOrPinnedSchema.assertAsync(raw)).toStrictEqual({ ...reference, version: 'v1' })
		expect(raw).toStrictEqual({ ...reference, version: 'v1', extra: true })
	})

	it('forwards invalid pin diagnostics without falling back to the free Schema', () => {
		for (const version of [undefined, 42]) {
			const raw = { ...reference, version }
			expect(nodeReferenceSchema.validate(raw).valid).toBe(true)
			const result = nodeReferenceOrPinnedSchema.validate(raw)
			expect(result.valid).toBe(false)
			expect(result).toStrictEqual(pinnedNodeReferenceSchema.validate(raw))
		}
	})

	it('uses own version presence rather than an inherited version', () => {
		const raw = { ...reference }
		Object.setPrototypeOf(raw, { version: 'v1' })
		expect(nodeReferenceOrPinnedSchema.validate(raw)).toStrictEqual(nodeReferenceSchema.validate(raw))
		expect(Object.hasOwn(nodeReferenceOrPinnedSchema.assert(raw), 'version')).toBe(false)
	})

	it('recognizes a non-enumerable own version key', () => {
		const raw = { ...reference }
		Object.defineProperty(raw, 'version', { value: 'v1' })
		expect(nodeReferenceOrPinnedSchema.assert(raw)).toStrictEqual({ ...reference, version: 'v1' })
	})

	it('delegates non-object rejection to the free reference Schema', () => {
		expect(nodeReferenceOrPinnedSchema.validate(null)).toStrictEqual(nodeReferenceSchema.validate(null))
	})
}
