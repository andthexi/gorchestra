import { PipeError, v, type Pipe, type PipeInput } from 'valleyed'

import type { LiteralInstruction } from '../binding'
import type { JSONValue } from '../json'

export type ReferenceNodeAST = {
	type: 'reference'
	module: string
	export: string
} & (
	| { selector?: never; version?: never }
	| { selector: string; version?: never }
	| { selector?: never; version: string }
)

export type PreparedReferenceNodeAST = {
	type: 'reference'
	module: string
	export: string
	version: string
	selector?: never
}

export type LocalNodeAST =
	| ReferenceNodeAST
	| {
			type: 'sequence'
			input?: boolean | { readonly [key: string]: JSONValue }
			output: boolean | { readonly [key: string]: JSONValue }
			returns: LiteralInstruction
			steps?: readonly { id: string; type: string; input?: LiteralInstruction }[]
			definitions?: never
	  }
export type NodeAST =
	| ReferenceNodeAST
	| (Omit<Extract<LocalNodeAST, { type: 'sequence' }>, 'definitions'> & {
			definitions?: Readonly<Record<string, LocalNodeAST>>
	  })
export type PreparedLocalNodeAST = PreparedReferenceNodeAST | Extract<LocalNodeAST, { type: 'sequence' }>
export type PreparedNodeAST =
	| PreparedReferenceNodeAST
	| (Omit<Extract<LocalNodeAST, { type: 'sequence' }>, 'definitions'> & {
			definitions?: Readonly<Record<string, PreparedLocalNodeAST>>
	  })

export const nonblank = v
	.string()
	.pipe(
		v.define<string, string>((value) =>
			value.trim().length > 0 ? value : PipeError.root('must not be blank', value),
		),
	)

export function strictObject<T extends Record<string, Pipe<unknown, unknown>>>(branches: T) {
	const validateKeys = v.compile(
		v.record(
			v.in(Object.keys(branches)),
			v.any<unknown>().pipe((value) => ({ value })),
		),
		{ allErrors: true },
	)
	return v
		.define<PipeInput<ReturnType<typeof v.object<T>>>, PipeInput<ReturnType<typeof v.object<T>>>>((value) => {
			const keys = validateKeys(value)
			return keys instanceof PipeError ? keys : value
		})
		.pipe(v.object(branches))
}

const validateReferenceFields = v.compile(
	strictObject({
		type: v.eq('reference'),
		module: nonblank,
		export: nonblank,
		selector: v.optional(nonblank),
		version: v.optional(nonblank),
	}),
	{ allErrors: true },
)

const preparedReferenceAST: Pipe<PreparedReferenceNodeAST, PreparedReferenceNodeAST> = strictObject({
	type: v.eq('reference'),
	module: nonblank,
	export: nonblank,
	version: nonblank,
})

const referenceAST: Pipe<ReferenceNodeAST, ReferenceNodeAST> = v.fromJson(
	v
		.define<ReferenceNodeAST, ReferenceNodeAST>((value) => {
			const fields = validateReferenceFields(value)
			return fields instanceof PipeError ? fields : value
		})
		.pipe(
			v.or([
				strictObject({ type: v.eq('reference'), module: nonblank, export: nonblank }),
				strictObject({ type: v.eq('reference'), module: nonblank, export: nonblank, selector: nonblank }),
				strictObject({ type: v.eq('reference'), module: nonblank, export: nonblank, version: nonblank }),
			]),
		),
)

const literalAST = strictObject({
	bind: v.eq('literal'),
	value: v
		.any<JSONValue>()
		.pipe(
			v.define<JSONValue, JSONValue>((value) =>
				value === undefined ? PipeError.root('Literal value is required', value) : value,
			),
		),
})
const schemaAST = v.or([
	v.boolean(),
	v.record(
		v.string(),
		v.any<JSONValue>().pipe((value) => ({ value })),
	),
])
const sequenceFields = {
	type: v.eq('sequence'),
	input: v.optional(schemaAST),
	output: schemaAST,
	returns: literalAST,
	steps: v.optional(v.array(strictObject({ id: nonblank, type: nonblank, input: v.optional(literalAST) }))),
}

function nodeShape<R extends ReferenceNodeAST | PreparedReferenceNodeAST>(reference: Pipe<R, R>) {
	const local = v.discriminate((value) => value.type, {
		reference,
		sequence: strictObject(sequenceFields),
	})
	return v.discriminate((value) => value.type, {
		reference,
		sequence: strictObject({ ...sequenceFields, definitions: v.optional(v.record(nonblank, local)) }),
	})
}

const validateNodeShape = v.compile(nodeShape(referenceAST), { allErrors: true })
const validatePreparedShape = v.compile(nodeShape(preparedReferenceAST), { allErrors: true })
export const nodeAST: Pipe<NodeAST, NodeAST> = v.fromJson(
	v.define<NodeAST, NodeAST>((value) => {
		const result = validateNodeShape(value)
		return result instanceof PipeError ? result : value
	}),
)
export const preparedNodeAST: Pipe<PreparedNodeAST, PreparedNodeAST> = v.define<PreparedNodeAST, PreparedNodeAST>(
	(value) => {
		const result = validatePreparedShape(value)
		return result instanceof PipeError ? result : value
	},
)

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('collects native sibling field diagnostics without losing paths or rejected values', () => {
		const validate = v.compile(strictObject({ module: nonblank, export: nonblank }), { allErrors: true })
		const result = validate({ module: '', export: ' ' })
		expect(result).toBeInstanceOf(PipeError)
		if (!(result instanceof PipeError)) throw new Error('Expected native validation error')
		expect(result.messages).toEqual([
			{ message: 'must not be blank', path: 'module', value: '' },
			{ message: 'must not be blank', path: 'export', value: ' ' },
		])
	})

	it('validates JSON reference strings with exact preserved identities', () => {
		const validate = v.compile(referenceAST, { allErrors: true })
		expect(validate('{"type":"reference","module":" tools ","export":"Review","version":"stable"}')).toEqual({
			type: 'reference',
			module: ' tools ',
			export: 'Review',
			version: 'stable',
		})
	})
}
