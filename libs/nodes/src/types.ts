import { Guarantee, Schema as SchemaInstance, Validator } from '@gorchestra/schema'
import type { Schema, SyncSchema } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

export const nonblankStringSchema: SyncSchema<string> = s.string().min(1)

export type NodeReference = {
	source: string
	package: string
	node: string
	selector?: string | undefined
	version?: never
}
const nodeReferenceSchema: SyncSchema<NodeReference> = s.object({
	source: nonblankStringSchema,
	package: nonblankStringSchema,
	node: nonblankStringSchema,
	selector: s.optional(nonblankStringSchema),
})

export type PinnedNodeReference = {
	source: string
	package: string
	node: string
	version: string
	selector?: never
}

export const pinnedNodeReferenceSchema: SyncSchema<PinnedNodeReference> = s.object({
	source: nonblankStringSchema,
	package: nonblankStringSchema,
	node: nonblankStringSchema,
	version: nonblankStringSchema,
})

const nodeReferenceValidator = new Validator<NodeReference | PinnedNodeReference, [], false>(
	() => (value, ctx) =>
		ctx.run<NodeReference | PinnedNodeReference, false>(
			value !== null && typeof value === 'object' && Object.hasOwn(value, 'version')
				? pinnedNodeReferenceSchema
				: nodeReferenceSchema,
			value,
		),
	false,
	Guarantee.none(),
)

export const nodeReferenceOrPinnedSchema: SyncSchema<NodeReference | PinnedNodeReference> = SchemaInstance.from({
	type: 'node-reference',
	validator: nodeReferenceValidator,
	arguments: [],
})

export const validationErrorSchema = s.object({
	code: s.is('validation'),
	errors: s.list(
		s.object({
			path: s.list(s.or([s.string(), s.number().int()])),
			messages: s.list(s.string()),
		}),
	),
})

export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }

export type MaybePromise<T> = T | Promise<T>

export type IsSchema<Condition, TrueCase, FalseCase> = Condition extends Schema ? TrueCase : FalseCase

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest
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
