import { PipeError, v, type Pipe } from 'valleyed'

import { nonblank, preparedNodeAST, strictObject, type PreparedNodeAST } from '../ast'
import { qualifyBinding } from '../binding'
import { compileSchema } from '../contracts'
import { inputPresence } from '../json'
import type { Failure } from '../node'
import type { RawOutcome } from './record-types'

const validateFailureShape = v.compile(
	strictObject({
		status: v.eq('failure'),
		error: strictObject({
			code: v.in(['execution', 'validation', 'interruption', 'binding'] as const),
			message: v.string(),
			boundary: v.optional(v.in(['input', 'output', 'continuation', 'error'] as const)),
		}),
	}),
)
export const validateFailure = v.compile(
	v.define<Failure, Failure>((value) => {
		const shape = validateFailureShape(value)
		return shape instanceof PipeError ? shape : value
	}),
)
const preparationFailure = v.or([
	strictObject({
		status: v.eq('failure'),
		error: strictObject({ code: v.eq('binding'), message: v.eq('Binding evaluation failed') }),
	}),
	strictObject({
		status: v.eq('failure'),
		error: strictObject({
			code: v.eq('validation'),
			boundary: v.eq('input'),
			message: v.eq('Node validation failed'),
		}),
	}),
	strictObject({
		status: v.eq('failure'),
		error: strictObject({ code: v.eq('execution'), message: v.eq('Node preparation failed') }),
	}),
])
const preparation = v.or([
	strictObject({ status: v.eq('success'), value: v.optional(v.any<unknown>()) }),
	preparationFailure,
])
const validateRawShape = v.compile(
	v.object({ status: v.in(['success', 'error', 'failure', 'wait', 'callChildren'] as const) }),
)
export const rawOutcome: Pipe<RawOutcome, RawOutcome> = v.define<RawOutcome, RawOutcome>((value) => {
	const shape = validateRawShape(value)
	return shape instanceof PipeError ? shape : value
})
const wait = strictObject({
	status: v.eq('wait'),
	duration: v
		.number()
		.pipe(
			v.define<number, number>((value) =>
				Number.isFinite(value) && value > 0 ? value : PipeError.root('Invalid wait duration', value),
			),
		),
	continuation: v.optional(v.any<unknown>()),
})
export const validateWait = v.compile(wait)
const childNode = preparedNodeAST.pipe(
	v.define<PreparedNodeAST, PreparedNodeAST>((ast) => {
		switch (ast.type) {
			case 'reference':
				return ast
			case 'sequence': {
				const definitions = ast.definitions ?? {}
				const active = new Set<string>()
				const visited = new Set<string>()
				const visit = (sequence: Extract<PreparedNodeAST, { type: 'sequence' }>): boolean => {
					if (sequence.input !== undefined) compileSchema(sequence.input)
					compileSchema(sequence.output)
					const ids = new Set<string>()
					const visible = new Map<string, boolean | undefined>()
					const steps = Array.from(sequence.steps ?? [])
					const validSteps = steps.every((step) => {
						if (ids.has(step.id) || !Object.hasOwn(definitions, step.type) || active.has(step.type))
							return false
						ids.add(step.id)
						const child = definitions[step.type]!
						if (child.type === 'sequence' && Object.hasOwn(step, 'input') !== (child.input !== undefined))
							return false
						if (
							step.input !== undefined &&
							qualifyBinding(step.input, sequence.input !== undefined, visible).length > 0
						)
							return false
						visible.set(step.id, child.type === 'reference' ? undefined : child.input !== undefined)
						return visitDefinition(step.type)
					})
					return (
						validSteps &&
						qualifyBinding(sequence.returns, sequence.input !== undefined, visible).length === 0
					)
				}
				const visitDefinition = (name: string): boolean => {
					if (visited.has(name)) return true
					active.add(name)
					const definition = definitions[name]!
					switch (definition.type) {
						case 'sequence':
							if (!visit(definition)) return false
							break
						case 'reference':
							break
						default:
							throw new TypeError('Invalid prepared child definition')
					}
					active.delete(name)
					visited.add(name)
					return true
				}
				try {
					if (!visit(ast)) return PipeError.root('Invalid prepared child definition', ast)
					for (const [name, definition] of Object.entries(definitions)) {
						if (visited.has(name) || definition.type !== 'sequence') continue
						if (!visitDefinition(name)) return PipeError.root('Invalid prepared child definition', ast)
					}
					return ast
				} catch {
					return PipeError.root('Invalid prepared child definition', ast)
				}
			}
			default:
				throw new TypeError('Invalid prepared child definition')
		}
	}),
)
const children = v
	.array(inputPresence(strictObject({ id: nonblank, node: childNode, input: v.optional(v.any<unknown>()) })))
	.pipe(
		v.define((value) =>
			value.length >= 1 && value.length <= 10 && new Set(value.map((child) => child.id)).size === value.length
				? value
				: PipeError.root('Invalid child batch', value),
		),
	)
export const validateChildren = v.compile(
	strictObject({
		status: v.eq('callChildren'),
		children,
		continuation: v.optional(v.any<unknown>()),
	}),
)
const processedChildren = strictObject({
	status: v.eq('callChildren'),
	children: v.array(
		inputPresence(
			strictObject({
				id: nonblank,
				node: preparedNodeAST,
				input: v.optional(v.any<unknown>()),
				run: v.array(nonblank),
			}),
		),
	),
	continuation: v.optional(v.any<unknown>()),
})
const processed = v.or([
	strictObject({ status: v.eq('success'), value: v.optional(v.any<unknown>()) }),
	strictObject({ status: v.eq('error'), error: v.optional(v.any<unknown>()) }),
	wait,
	processedChildren,
	v.define<Failure, Failure>((value) => {
		const shape = validateFailure(value)
		return shape instanceof PipeError ? shape : value
	}),
])
const address = [
	strictObject({ type: v.eq('step'), stepId: nonblank, previous: nonblank }),
	strictObject({ type: v.eq('nested'), previous: nonblank }),
] as const
const fields = {
	id: nonblank,
	run: v
		.array(nonblank)
		.pipe(v.define<string[], string[]>((value) => (value.length > 0 ? value : PipeError.root('Empty run', value)))),
	scope: v.array(nonblank),
	returned: v.optional(strictObject({ at: v.string(), outcome: rawOutcome })),
	processed: v.optional(strictObject({ at: v.string(), outcome: processed })),
}
export const validateInvocations = v.compile(
	v.fromJson(
		v.array(
			v.or([
				strictObject({
					...fields,
					stage: v.or([
						inputPresence(
							strictObject({
								type: v.eq('initial'),
								node: preparedNodeAST,
								input: v.optional(v.any<unknown>()),
							}),
						),
						...address,
						strictObject({ type: v.eq('final'), previous: nonblank }),
					]),
					turn: strictObject({ type: v.eq('start') }),
					prepared: v.optional(strictObject({ at: v.string(), outcome: preparation })),
				}),
				strictObject({
					...fields,
					stage: v.or([strictObject({ type: v.eq('initial') }), ...address]),
					turn: strictObject({ type: v.eq('resume'), from: nonblank }),
				}),
			]),
		),
	),
	{ allErrors: true },
)

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest
	it('qualifies shared local definitions and unused sequences before accepting a prepared child', () => {
		const leaf = { type: 'sequence', output: true, returns: { bind: 'literal', value: true } } as const
		const ast: PreparedNodeAST = {
			type: 'sequence',
			output: true,
			definitions: { Leaf: leaf, Unused: { ...leaf, returns: { bind: 'object', fields: {} } } },
			steps: [
				{ id: 'first', type: 'Leaf' },
				{ id: 'second', type: 'Leaf' },
			],
			returns: {
				bind: 'array',
				items: [
					{ bind: 'step', step: 'first', channel: 'output' },
					{ bind: 'step', step: 'second', channel: 'output' },
				],
			},
		}
		const outcome = { status: 'callChildren', children: [{ id: 'child', node: ast }], continuation: null }
		expect(validateChildren(outcome)).toEqual(outcome)
		for (const invalid of [
			{
				...ast,
				steps: [
					{ id: 'same', type: 'Leaf' },
					{ id: 'same', type: 'Leaf' },
				],
			},
			{ ...ast, steps: [{ id: 'missing', type: 'Missing' }] },
			{ ...ast, definitions: { Leaf: leaf, Unused: { ...leaf, returns: { bind: 'input' } } } },
			{ ...ast, definitions: { Leaf: leaf, Unused: { ...leaf, steps: [{ id: 'cycle', type: 'Unused' }] } } },
			{ ...ast, definitions: { Leaf: leaf, Unused: { ...leaf, output: { type: 'invalid' } } } },
		]) {
			expect(
				validateChildren({
					...outcome,
					children: [{ id: 'child', node: { ...invalid, returns: { bind: 'literal', value: true } } }],
				}),
			).toBeInstanceOf(PipeError)
		}
	})
	it('retains local input presence and prior channel guards while deferring imported capability', () => {
		const noInput = { type: 'sequence', output: true, returns: { bind: 'literal', value: true } } as const
		const ast: PreparedNodeAST = {
			type: 'sequence',
			input: true,
			output: true,
			definitions: {
				NoInput: noInput,
				Input: { ...noInput, input: true },
				Imported: { type: 'reference', module: 'work', export: 'Node', version: 'v1' },
			},
			steps: [
				{ id: 'prior', type: 'NoInput' },
				{ id: 'current', type: 'Input', input: { bind: 'input' } },
			],
			returns: { bind: 'step', step: 'current', channel: 'input' },
		}
		const outcome = { status: 'callChildren', children: [{ id: 'child', node: ast }] }
		expect(validateChildren(outcome)).toEqual(outcome)
		for (const steps of [
			[{ id: 'prior', type: 'NoInput', input: { bind: 'literal', value: true } }],
			[{ id: 'current', type: 'Input' }],
			[
				{ id: 'prior', type: 'NoInput' },
				{ id: 'current', type: 'Input', input: { bind: 'step', step: 'prior', channel: 'input' } },
			],
			[{ id: 'current', type: 'Input', input: { bind: 'step', step: 'current', channel: 'output' } }],
			[
				{
					id: 'current',
					type: 'Input',
					input: { bind: 'array', items: [{ bind: 'step', step: 'future', channel: 'output' }] },
				},
			],
		]) {
			expect(
				validateChildren({
					...outcome,
					children: [{ id: 'child', node: { ...ast, steps, returns: { bind: 'literal', value: true } } }],
				}),
			).toBeInstanceOf(PipeError)
		}
		const imported = {
			...ast,
			steps: [{ id: 'current', type: 'Imported' }],
			returns: { bind: 'step', step: 'current', channel: 'input' },
		}
		expect(validateChildren({ ...outcome, children: [{ id: 'child', node: imported }] })).not.toBeInstanceOf(
			PipeError,
		)
	})
}
