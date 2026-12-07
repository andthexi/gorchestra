import { PipeError, v, type Pipe, type PipeInput } from 'valleyed'

import { inputPresence, type JSONValue } from '../json'

export type BindingAST =
	| { readonly bind: 'literal'; readonly value: JSONValue }
	| { readonly bind: 'input'; readonly path?: readonly (string | number)[] }
	| {
			readonly bind: 'step'
			readonly step: string
			readonly channel: 'input' | 'output'
			readonly path?: readonly (string | number)[]
	  }
	| { readonly bind: 'object'; readonly fields: Readonly<Record<string, BindingAST>> }
	| { readonly bind: 'array'; readonly items: readonly BindingAST[] }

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
			returns: BindingAST
			steps?: readonly { id: string; type: string; input?: BindingAST }[]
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
const bindingPath = v.optional(
	v.array(v.or([v.string(), v.number().pipe(v.custom<number>(Number.isInteger, 'Path index must be an integer'))])),
)
const bindingAST: Pipe<BindingAST, BindingAST> = v.lazy(() =>
	v.define<BindingAST, BindingAST>((value) => {
		if (typeof value === 'object' && value !== null && 'path' in value && value.path === undefined)
			return PipeError.root('Binding path cannot be undefined', value.path, 'path')
		const result = validateBindingShape(value)
		return result instanceof PipeError ? result : value
	}),
)
const validateBindingShape = v.compile(
	v.discriminate((entry) => entry.bind, {
		literal: literalAST,
		input: strictObject({ bind: v.eq('input'), path: bindingPath }),
		step: strictObject({
			bind: v.eq('step'),
			step: nonblank,
			channel: v.in(['input', 'output'] as const),
			path: bindingPath,
		}),
		object: strictObject({ bind: v.eq('object'), fields: v.record(v.string(), bindingAST) }),
		array: strictObject({ bind: v.eq('array'), items: v.array(bindingAST) }),
	}),
	{ allErrors: true },
)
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
	returns: bindingAST,
	steps: v.optional(
		v.array(inputPresence(strictObject({ id: nonblank, type: nonblank, input: v.optional(bindingAST) }))),
	),
}

function nodeShape<R extends ReferenceNodeAST | PreparedReferenceNodeAST>(reference: Pipe<R, R>) {
	const local = v.discriminate((value) => value.type, {
		reference,
		sequence: inputPresence(strictObject(sequenceFields)),
	})
	return v.discriminate((value) => value.type, {
		reference,
		sequence: inputPresence(
			strictObject({ ...sequenceFields, definitions: v.optional(v.record(nonblank, local)) }),
		),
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

	it('validates recursive built-in Binding shapes and preserves nested native sibling diagnostics', () => {
		const validate = v.compile(nodeAST, { allErrors: true })
		const returns: BindingAST = {
			bind: 'object',
			fields: {
				input: { bind: 'input', path: ['name'] },
				nested: {
					bind: 'array',
					items: [
						{ bind: 'step', step: 'prior', channel: 'output', path: [-1] },
						{ bind: 'literal', value: { bind: 'custom' } },
					],
				},
			},
		}
		const ast = { type: 'sequence', input: true, output: true, returns }
		expect(validate(JSON.stringify(ast))).toEqual(ast)
		const prepared = v.compile(preparedNodeAST, { allErrors: true })
		expect(prepared(ast)).toEqual(ast)
		const result = validate({
			...ast,
			returns: {
				bind: 'object',
				fields: { first: { bind: 'step', step: '', channel: 'bad' }, second: { bind: 'input', path: [0.5] } },
			},
		})
		expect(result).toBeInstanceOf(PipeError)
		if (!(result instanceof PipeError)) throw new Error('Expected native errors')
		expect(result.messages.map((message) => message.path)).toEqual(
			expect.arrayContaining([
				'returns.fields.first.step',
				'returns.fields.first.channel',
				'returns.fields.second.path.0.0',
				'returns.fields.second.path.0.1',
			]),
		)
		for (const invalid of [
			{ bind: 'custom' },
			{ bind: 'literal' },
			{ bind: 'array' },
			{ bind: 'object' },
			{ bind: 'input', extra: true },
			{ bind: 'object', fields: { invalid: { bind: 'array', items: [{}] } } },
		])
			for (const check of [validate, prepared])
				expect(check({ ...ast, returns: invalid })).toBeInstanceOf(PipeError)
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

	it('preserves strict full shape chains for authored and prepared sequence input boundaries', () => {
		const sequence = { type: 'sequence', output: true, returns: { bind: 'literal', value: true } }
		for (const pipe of [nodeAST, preparedNodeAST]) {
			const validate = v.compile(pipe, { allErrors: true })
			for (const [value, path] of [
				[{ ...sequence, extra: true }, 'extra'],
				[{ ...sequence, definitions: { Local: { ...sequence, extra: true } } }, 'definitions.Local.extra'],
				[{ ...sequence, steps: [{ id: 'step', type: 'Local', extra: true }] }, 'steps.0.extra'],
				[{ type: 'reference', module: 'work', export: 'Work', version: 'v1', extra: true }, 'extra'],
			] as const) {
				const result = validate(value)
				expect(result).toBeInstanceOf(PipeError)
				if (!(result instanceof PipeError)) throw new Error('Expected strict shape validation')
				expect(result.messages.map((message) => message.path)).toContain(path)
			}
			const valid = validate(sequence)
			expect(valid).toEqual(sequence)
			expect(valid).not.toHaveProperty('input')
			const supplied = validate({ ...sequence, input: undefined })
			expect(supplied).toBeInstanceOf(PipeError)
		}
	})
}
