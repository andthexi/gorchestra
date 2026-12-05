import type { AnySchema } from 'ajv/dist/2020.js'
import { v } from 'valleyed'

import { bindingInstruction, type Binding, type LiteralInstruction } from '../binding'
import { compileContract, compileSchema, type CompiledContract, type NodeContract } from '../contracts'
import type { JSONValue } from '../json'
import type { NodeDefinition, NodeOutcome, NodeRun } from './callbacks'
import type { StageTypes, InitialTypes, RetainedDefinition } from './node-types'

const definitions = new WeakMap<object, RetainedDefinition>()
const passthroughOutput = compileSchema<JSONValue>({})
let constructSequence: (
	input: CompiledContract<JSONValue>,
	output: CompiledContract<JSONValue>,
	steps: RetainedDefinition['steps'],
	binding: Binding,
) => Node<JSONValue, JSONValue, JSONValue, JSONValue, StageTypes>

export function nodeDefinition(node: Node<JSONValue, JSONValue, JSONValue, JSONValue, StageTypes>) {
	const definition = definitions.get(node)
	if (!definition) throw new TypeError('Invalid Node definition')
	return definition
}

export function sequenceNode(
	input: CompiledContract<JSONValue>,
	output: CompiledContract<JSONValue>,
	steps: RetainedDefinition['steps'],
	binding: Binding,
) {
	return constructSequence(input, output, steps, binding)
}

function aggregateError(schemas: readonly (AnySchema | undefined)[]): AnySchema | undefined {
	const present = schemas.filter((schema) => schema !== undefined)
	return present.length === 0 ? undefined : present.length === 1 ? present[0] : { anyOf: present }
}

export class Node<
	Input extends JSONValue,
	Output extends JSONValue,
	Error extends JSONValue = never,
	Continuation extends JSONValue = never,
	Stages extends StageTypes = InitialTypes<Input, Output, Error, Continuation>,
> {
	declare private readonly nodeType: {
		input: Input
		output: Output
		error: Error
		continuation: Continuation
		stages: Stages
	}

	private constructor(definition: RetainedDefinition) {
		definitions.set(this, definition)
	}

	static {
		constructSequence = (input, output, steps, binding) =>
			new Node({
				run: (_context: unknown, invocation: { input?: unknown }) => ({
					status: 'success',
					value: invocation.input,
				}),
				input,
				output: passthroughOutput,
				error: undefined,
				continuation: undefined,
				steps: [...steps],
				finalizer: { type: 'binding', binding },
				publicOutput: output,
				publicError: aggregateError(steps.map((step) => nodeDefinition(step.node).publicError)),
			})
	}

	static from<
		Input extends JSONValue,
		Output extends JSONValue,
		Error extends JSONValue = never,
		Continuation extends JSONValue = never,
	>(
		this: void,
		definition: NodeDefinition<Input, Output, Error, Continuation>,
	): Node<Input, Output, Error, Continuation> {
		const parsed = v.validate(
			v.custom<NodeDefinition<Input, Output, Error, Continuation>>(
				(value) =>
					typeof value === 'object' && value !== null && typeof Reflect.get(value, 'run') === 'function',
				'Invalid Node definition',
			),
			definition,
		)
		if (!parsed.valid) throw new TypeError('Invalid Node definition')
		const input = compileContract<Input>(parsed.value.input)
		const output = compileContract<Output>(parsed.value.output)
		const error = 'error' in parsed.value ? compileContract<Error>(parsed.value.error) : undefined
		const continuation =
			'continuation' in parsed.value ? compileContract<Continuation>(parsed.value.continuation) : undefined
		return new Node({
			run: parsed.value.run,
			input,
			output,
			error,
			continuation,
			steps: [],
			finalizer: undefined,
			publicOutput: output,
			publicError: error?.schema,
		})
	}

	step<
		const Id extends string,
		I extends JSONValue,
		O extends JSONValue,
		E extends JSONValue,
		C extends JSONValue,
		S extends StageTypes,
		Instruction extends LiteralInstruction<unknown>,
		Value extends NoInfer<I>,
	>(
		id: Id,
		node: Node<I, O, E, C, S>,
		input: Binding<Instruction, Value>,
	): Node<
		Input,
		Output,
		Error | E,
		Continuation,
		{
			initialOutput: Stages['initialOutput']
			initialError: Stages['initialError']
			steps: Stages['steps'] & Record<Id, { input: I; output: O }>
			address: {
				continuation: Stages['address']['continuation']
				finalizer: true
				steps: Stages['address']['steps'] | { id: Id; node: S['address'] }
			}
			preparation: Stages['preparation'] | S['preparation'] | undefined
			workOutcome: Stages['workOutcome'] | S['outcome']
			outcome: Stages['workOutcome'] | S['outcome'] | NodeOutcome<Output>
		}
	> {
		const definition = nodeDefinition(this)
		if (typeof id !== 'string' || id.trim().length === 0 || definition.steps.some((step) => step.id === id))
			throw new TypeError('Invalid step ID')
		if (!(node instanceof Node)) throw new TypeError('Invalid step Node')
		const child = nodeDefinition(node)
		bindingInstruction(input)
		return new Node({
			...definition,
			steps: [...definition.steps, { id, node, input }],
			finalizer: definition.finalizer ?? { type: 'initial' },
			publicError: aggregateError([definition.publicError, child.publicError]),
		})
	}

	returns<O extends JSONValue, Instruction extends LiteralInstruction<unknown>, Value extends NoInfer<O>>(
		outputContract: NodeContract<O>,
		binding: Binding<Instruction, Value>,
	): Node<
		Input,
		O,
		Error,
		Continuation,
		{
			initialOutput: Stages['initialOutput']
			initialError: Stages['initialError']
			steps: Stages['steps']
			address: {
				continuation: Stages['address']['continuation']
				finalizer: true
				steps: Stages['address']['steps']
			}
			preparation: Stages['preparation'] | undefined
			workOutcome: Stages['workOutcome']
			outcome: Stages['workOutcome'] | NodeOutcome<O>
		}
	> {
		const definition = nodeDefinition(this)
		bindingInstruction(binding)
		const output = compileContract<O>(outputContract)
		return new Node({ ...definition, finalizer: { type: 'binding', binding }, publicOutput: output })
	}
}

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('retains immutable construction, initial capability, default and explicit finalizers', async () => {
		const { Binding } = await import('../binding')
		let calls = 0
		const original = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				calls += 1
				return { status: 'success', value: 'Draft' }
			},
		})
		const child = Node.from({
			input: v.string(),
			output: v.boolean(),
			error: v.string(),
			run: () => {
				calls += 1
				return { status: 'success', value: true }
			},
		})
		const appended = original.step(' review ', child, Binding.literal('Review'))
		const returned = appended.returns(v.boolean(), Binding.literal(true))
		const later = returned.step('cleanup', child, Binding.literal('Clean'))
		const source = nodeDefinition(original)
		const chain = nodeDefinition(later)
		expect(source.steps).toEqual([])
		expect(source.finalizer).toBeUndefined()
		expect(nodeDefinition(appended).finalizer).toEqual({ type: 'initial' })
		expect(nodeDefinition(appended).publicOutput).toBe(source.output)
		expect(nodeDefinition(returned).steps).toHaveLength(1)
		expect(chain.steps.map((step) => step.id)).toEqual([' review ', 'cleanup'])
		expect(chain.finalizer).toBe(nodeDefinition(returned).finalizer)
		expect(chain.run).toBe(source.run)
		expect(chain.output).toBe(source.output)
		expect(chain.error).toBeUndefined()
		expect(chain.continuation).toBeUndefined()
		expect(chain.publicOutput.schema).toEqual({ type: 'boolean' })
		expect(nodeDefinition(appended).publicError).toBe(nodeDefinition(child).error?.schema)
		expect(source.publicError).toBeUndefined()
		expect(
			nodeDefinition(original.step('no-errors', original, Binding.literal('Draft'))).publicError,
		).toBeUndefined()
		expect(chain.publicError).toEqual({ anyOf: [{ type: 'string' }, { type: 'string' }] })
		expect(calls).toBe(0)
		expect(() => appended.step(' review ', child, Binding.literal('Review'))).toThrow(TypeError)
		expect(() => original.step('review', appended, Binding.literal('Review'))).not.toThrow()
	})

	it('rejects forged children and Bindings and compiles return contracts immediately', async () => {
		const { Binding } = await import('../binding')
		const node = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: 'Draft' }),
		})
		const step = (id: unknown, child: unknown, binding: unknown): unknown =>
			Reflect.apply(node.step.bind(node), node, [id, child, binding])
		for (const id of ['', ' ', 1, null])
			expect((): unknown => step(id, node, Binding.literal('Draft'))).toThrow(TypeError)
		for (const child of [null, {}, Object.create(Node.prototype)])
			expect((): unknown => step('review', child, Binding.literal('Draft'))).toThrow(TypeError)
		for (const binding of [
			undefined,
			null,
			{},
			{ bind: 'literal', value: 'Draft' },
			() => 'Draft',
			Object.create(Binding.prototype),
		]) {
			expect((): unknown => step('review', node, binding)).toThrow(TypeError)
			expect((): unknown => Reflect.apply(node.returns.bind(node), node, [v.string(), binding])).toThrow(
				TypeError,
			)
		}
		for (const contract of [
			undefined,
			null,
			{},
			v.define<string, string>(() => '', { schema: () => ({ type: 'string', minLenght: 1 }) }),
		]) {
			expect((): unknown =>
				Reflect.apply(node.returns.bind(node), node, [contract, Binding.literal('Draft')]),
			).toThrow(TypeError)
		}
	})

	it('rejects malformed required and supplied optional contracts before authoring code runs', () => {
		const PublicNode = Node
		let executions = 0
		const definition = {
			input: v.string(),
			output: v.string(),
			run: () => {
				executions += 1
				return { status: 'success', value: '' }
			},
		}
		const fromUnknown = (definition: unknown): unknown => Reflect.apply(PublicNode.from, PublicNode, [definition])
		for (const malformed of [
			null,
			undefined,
			'not a definition',
			{},
			{ ...definition, input: null },
			{ ...definition, output: {} },
			{ ...definition, run: undefined },
			{ ...definition, error: undefined },
			{ ...definition, error: null },
			{ ...definition, continuation: false },
		]) {
			expect(() => fromUnknown(malformed)).toThrow(TypeError)
		}
		expect(executions).toBe(0)
	})

	it('compiles every supplied contract without invoking authoring transformations', () => {
		let transformations = 0
		const contract = v.string().pipe((value) => {
			transformations += 1
			return value.trim()
		})
		const definition: NodeDefinition<string, string, string, string> = {
			input: contract,
			output: contract,
			error: contract,
			continuation: contract,
			run: () => ({ status: 'success', value: 'Draft' }),
		}
		expect(Node.from(definition)).toBeInstanceOf(Node)
		const invalid = v.define<string, string>(() => '', {
			schema: () => ({ type: 'string', minLenght: 1 }),
		})
		for (const boundary of ['input', 'output', 'error', 'continuation']) {
			expect(() => Node.from({ ...definition, [boundary]: invalid })).toThrow(TypeError)
		}
		expect(transformations).toBe(0)
	})

	it('retains compiled context without cloning or freezing live dependencies', () => {
		const input = v.string()
		const output = v.boolean()
		const error = v.string()
		const continuation = v.null()
		const run: NodeRun<string, boolean, string, null> = () => ({ status: 'success', value: true })
		const definition = { input, output, error, continuation, run }
		const node = Node.from(definition)
		definition.run = () => ({ status: 'success', value: false })
		const retained = definitions.get(node)
		expect(retained?.run).toBe(run)
		expect(retained?.input.schema).toEqual({ type: 'string' })
		expect(retained?.output.schema).toEqual({ type: 'boolean' })
		expect(retained?.error?.schema).toEqual({ type: 'string' })
		expect(retained?.continuation?.schema).toEqual({ type: 'null' })
		for (const live of [input, output, error, continuation, run, retained?.input.validate]) {
			expect(Object.isFrozen(live)).toBe(false)
		}
	})
}
