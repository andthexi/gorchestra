import type { AnySchema } from 'ajv/dist/2020.js'
import { v } from 'valleyed'

import { Binding, createBinding } from '../binding'
import { compileContract, compileSchema, type CompiledContract, type NodeContract } from '../contracts'
import type { JSONValue } from '../json'
import type { NodeDefinition, NodeOutcome, NodeRun } from './callbacks'
import type {
	BindingAccumulator,
	BindingReturnFactory,
	StageTypes,
	InitialTypes,
	SequenceTypes,
	RetainedDefinition,
	AppendedSequenceTypes,
	AnyNode,
} from './node-types'

const definitions = new WeakMap<object, RetainedDefinition>()
const constructionToken = Symbol()
const passthroughOutput = compileSchema<JSONValue>({})
let constructSequence: <Input extends JSONValue | undefined, Output extends JSONValue>(
	input: CompiledContract<Exclude<Input, undefined>> | undefined,
	output: CompiledContract<Output>,
	steps: RetainedDefinition['steps'],
	binding: Binding<JSONValue, never>,
) => Sequence<Input, Output>

export function nodeDefinition(
	node: Node<JSONValue, JSONValue, JSONValue, JSONValue, StageTypes>,
): RetainedDefinition & { input: CompiledContract<JSONValue> }
export function nodeDefinition(node: AnyNode): RetainedDefinition
export function nodeDefinition(node: AnyNode): RetainedDefinition {
	const definition = definitions.get(node)
	if (!definition) throw new TypeError('Invalid Node definition')
	return definition
}

export function sequenceNode(
	input: CompiledContract<JSONValue> | undefined,
	output: CompiledContract<JSONValue>,
	steps: RetainedDefinition['steps'],
	binding: Binding<JSONValue, never>,
): AnyNode {
	return constructSequence<JSONValue | undefined, JSONValue>(input, output, steps, binding)
}

function aggregateError(schemas: readonly (AnySchema | undefined)[]): AnySchema | undefined {
	const present = schemas.filter((schema) => schema !== undefined)
	return present.length === 0 ? undefined : present.length === 1 ? present[0] : { anyOf: present }
}

export class Node<
	Input extends JSONValue | undefined,
	Output extends JSONValue,
	Error extends JSONValue = never,
	Continuation extends JSONValue = never,
	Stages extends StageTypes = InitialTypes<Input, Output, Error, Continuation>,
> {
	declare protected readonly nodeType: {
		input: Input
		output: Output
		error: Error
		continuation: Continuation
		stages: Stages
	}

	protected constructor(definition: RetainedDefinition, token: typeof constructionToken) {
		if (token !== constructionToken) throw new TypeError('Invalid Node construction')
		definitions.set(this, definition)
	}

	static sequence<
		Input extends JSONValue,
		Output extends JSONValue,
		Factory extends BindingReturnFactory<NoInfer<Output>, Input, Record<never, never>>,
	>(
		this: void,
		definition: {
			input: [Input] extends [never] ? never : NodeContract<Input>
			output: NodeContract<Output>
			returns: Factory
			run?: never
		},
	): Sequence<Input, Output>
	static sequence<
		Output extends JSONValue,
		Factory extends BindingReturnFactory<NoInfer<Output>, undefined, Record<never, never>>,
	>(
		this: void,
		definition: { input?: never; output: NodeContract<Output>; returns: Factory; run?: never },
	): Sequence<undefined, Output>
	static sequence<
		Input extends JSONValue,
		Output extends JSONValue,
		Factory extends BindingReturnFactory<NoInfer<Output>, Input, Record<never, never>>,
	>(
		this: void,
		definition: {
			input?: NodeContract<Input>
			output: NodeContract<Output>
			returns: Factory
			run?: never
		},
	): Sequence<Input | undefined, Output> {
		const parsed = v.validate(
			v.custom<typeof definition>(
				(value) =>
					typeof value === 'object' &&
					value !== null &&
					'output' in value &&
					'returns' in value &&
					!('run' in value),
				'Invalid sequence definition',
			),
			definition,
		)
		if (!parsed.valid) throw new TypeError('Invalid sequence definition')
		const input =
			'input' in parsed.value ? compileContract<Exclude<Input, undefined>>(parsed.value.input) : undefined
		const output = compileContract<Output>(parsed.value.output)
		const binding = createBinding<Output, BindingAccumulator<Input | undefined, Record<never, never>>>(
			parsed.value.returns as BindingReturnFactory<Output, Input | undefined, Record<never, never>>,
			{ input: input !== undefined, steps: [] },
		)
		return constructSequence<Input | undefined, Output>(input, output, [], binding)
	}

	static from<
		Input extends JSONValue,
		Output extends JSONValue,
		Error extends JSONValue = never,
		Continuation extends JSONValue = never,
	>(
		this: void,
		definition: NodeDefinition<Input, Output, Error, Continuation>,
	): Node<Input, Output, Error, Continuation>
	static from<
		Input extends undefined,
		Output extends JSONValue,
		Error extends JSONValue = never,
		Continuation extends JSONValue = never,
	>(
		this: void,
		definition: NodeDefinition<Input, Output, Error, Continuation>,
	): Node<Input, Output, Error, Continuation>
	static from<Output extends JSONValue, Error extends JSONValue = never, Continuation extends JSONValue = never>(
		this: void,
		definition: NodeDefinition<undefined, Output, Error, Continuation>,
	): Node<undefined, Output, Error, Continuation>
	static from<
		Input extends JSONValue,
		Output extends JSONValue,
		Error extends JSONValue = never,
		Continuation extends JSONValue = never,
	>(
		this: void,
		definition:
			NodeDefinition<Input, Output, Error, Continuation> | NodeDefinition<undefined, Output, Error, Continuation>,
	): Node<Input | undefined, Output, Error, Continuation> {
		const parsed = v.validate(
			v.custom<typeof definition>(
				(value) =>
					typeof value === 'object' && value !== null && typeof Reflect.get(value, 'run') === 'function',
				'Invalid Node definition',
			),
			definition,
		)
		if (!parsed.valid) throw new TypeError('Invalid Node definition')
		const input = 'input' in parsed.value ? compileContract<Input>(parsed.value.input) : undefined
		const output = compileContract<Output>(parsed.value.output)
		const error = 'error' in parsed.value ? compileContract<Error>(parsed.value.error) : undefined
		const continuation =
			'continuation' in parsed.value ? compileContract<Continuation>(parsed.value.continuation) : undefined
		return new Node(
			{
				run: parsed.value.run,
				input,
				output,
				error,
				continuation,
				steps: [],
				finalizer: undefined,
				publicOutput: output,
				publicError: error?.schema,
			},
			constructionToken,
		)
	}
}

class Sequence<
	Input extends JSONValue | undefined,
	Output extends JSONValue,
	Error extends JSONValue = never,
	Continuation extends JSONValue = never,
	Stages extends StageTypes = SequenceTypes<Input, Output, Error, Continuation>,
> extends Node<Input, Output, Error, Continuation, Stages> {
	private constructor(definition: RetainedDefinition, token: typeof constructionToken) {
		super(definition, token)
	}

	static {
		constructSequence = (input, output, steps, binding) =>
			new Sequence(
				{
					run: (_context: unknown, invocation: { input?: unknown }) => ({
						status: 'success',
						value: invocation.input,
					}),
					input,
					output: passthroughOutput,
					error: undefined,
					continuation: undefined,
					steps: [...steps],
					finalizer: {
						type: 'binding',
						binding,
						bindingVisibility: { input: input !== undefined, steps: steps.map((step) => step.id) },
					},
					publicOutput: output,
					publicError: aggregateError(steps.map((step) => nodeDefinition(step.node).publicError)),
				},
				constructionToken,
			)
	}

	step<
		const Id extends string,
		I extends JSONValue | undefined,
		O extends JSONValue,
		E extends JSONValue,
		C extends JSONValue,
		S extends StageTypes,
	>(
		id: Id,
		node: Node<I, O, E, C, S>,
		...inputs: [I] extends [undefined]
			? []
			: [input: BindingReturnFactory<NoInfer<Exclude<I, undefined>>, Input, Stages['steps']>]
	): Sequence<Input, Output, Error | E, Continuation, AppendedSequenceTypes<Stages, Id, I, O, S, Output>> {
		if (!(this instanceof Sequence)) throw new TypeError('Invalid Sequence definition')
		const definition = nodeDefinition(this)
		if (typeof id !== 'string' || id.trim().length === 0 || definition.steps.some((step) => step.id === id))
			throw new TypeError('Invalid step ID')
		if (!(node instanceof Node)) throw new TypeError('Invalid step Node')
		const child = nodeDefinition(node)
		if (inputs.length !== (child.input === undefined ? 0 : 1)) throw new TypeError('Invalid step input presence')
		const inputFactory = inputs[0]
		if (child.input !== undefined && inputFactory === undefined) throw new TypeError('Invalid step input presence')
		const input =
			inputFactory === undefined
				? undefined
				: createBinding<Exclude<I, undefined>, BindingAccumulator<Input, Stages['steps']>>(inputFactory, {
						input: definition.input !== undefined,
						steps: definition.steps.map((step) => ({
							id: step.id,
							input: nodeDefinition(step.node).input !== undefined,
						})),
					})
		return new Sequence(
			{
				...definition,
				steps: [
					...definition.steps,
					{
						id,
						node,
						...(input === undefined
							? {}
							: {
									input,
									bindingVisibility: {
										input: definition.input !== undefined,
										steps: definition.steps.map((step) => step.id),
									},
								}),
					},
				],
				publicError: aggregateError([definition.publicError, child.publicError]),
			},
			constructionToken,
		)
	}

	returns<O extends JSONValue, Factory extends BindingReturnFactory<NoInfer<O>, Input, Stages['steps']>>(
		outputContract: NodeContract<O>,
		factory: Factory,
	): Sequence<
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
		if (!(this instanceof Sequence)) throw new TypeError('Invalid Sequence definition')
		const definition = nodeDefinition(this)
		const output = compileContract<O>(outputContract)
		const binding = createBinding<O, BindingAccumulator<Input, Stages['steps']>>(factory, {
			input: definition.input !== undefined,
			steps: definition.steps.map((step) => ({
				id: step.id,
				input: nodeDefinition(step.node).input !== undefined,
			})),
		})
		return new Sequence(
			{
				...definition,
				finalizer: {
					type: 'binding',
					binding,
					bindingVisibility: {
						input: definition.input !== undefined,
						steps: definition.steps.map((step) => step.id),
					},
				},
				publicOutput: output,
			},
			constructionToken,
		)
	}
}

if (import.meta.vitest) {
	const { it, expect, expectTypeOf } = import.meta.vitest
	type NodeChannels<N> =
		N extends Node<infer I, infer O, infer E, infer C, infer S>
			? { input: I; output: O; error: E; continuation: C; stages: S }
			: never
	type IsSequence<N> = 'step' extends keyof N ? true : false

	it('retains immutable sequence construction and explicit finalizers', () => {
		let calls = 0
		const child = Node.from({
			input: v.string(),
			output: v.boolean(),
			error: v.string(),
			run: () => {
				calls += 1
				return { status: 'success', value: true }
			},
		})
		const original = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
		const appended = original.step(' review ', child, (b) => b.literal('Review'))
		const returned = appended.returns(v.string(), (b) => b.literal('done'))
		const later = returned.step('cleanup', child, (b) => b.literal('Clean'))
		const source = nodeDefinition(original)
		const chain = nodeDefinition(later)
		const originalBinding = nodeDefinition(original).finalizer
		if (originalBinding?.type !== 'binding') throw new Error('Expected sequence finalizer')
		expect(source.steps).toEqual([])
		expect(source.finalizer).toEqual({
			type: 'binding',
			binding: originalBinding.binding,
			bindingVisibility: { input: true, steps: [] },
		})
		expect(nodeDefinition(appended).steps).toHaveLength(1)
		expect(nodeDefinition(appended).finalizer).toBe(source.finalizer)
		expect(nodeDefinition(appended).publicOutput).toBe(source.publicOutput)
		expect(nodeDefinition(appended).publicOutput.schema).toEqual({ type: 'boolean' })
		expect(nodeDefinition(returned).steps).toHaveLength(1)
		expect(chain.steps.map((step) => step.id)).toEqual([' review ', 'cleanup'])
		expect(chain.finalizer).toBe(nodeDefinition(returned).finalizer)
		expect(nodeDefinition(appended).steps[0]?.bindingVisibility).toEqual({ input: true, steps: [] })
		expect(chain.steps[1]?.bindingVisibility).toEqual({ input: true, steps: [' review '] })
		if (chain.finalizer?.type !== 'binding') throw new Error('Expected finalizer')
		expect(chain.finalizer.bindingVisibility).toEqual({ input: true, steps: [' review '] })
		expect(nodeDefinition(later.returns(v.string(), (b) => b.literal('later'))).finalizer).toMatchObject({
			bindingVisibility: { input: true, steps: [' review ', 'cleanup'] },
		})
		expect(chain.run).toBe(source.run)
		expect(chain.output).toBe(source.output)
		expect(chain.error).toBeUndefined()
		expect(chain.continuation).toBeUndefined()
		expect(chain.input).toBe(source.input)
		expect(chain.publicOutput.schema).toEqual({ type: 'string' })
		expect(nodeDefinition(appended).publicError).toBe(nodeDefinition(child).error?.schema)
		expect(source.publicError).toBeUndefined()
		expect(
			nodeDefinition(original.step('no-errors', original, (b) => b.literal('Draft'))).publicError,
		).toBeUndefined()
		expect(chain.publicError).toEqual({ anyOf: [{ type: 'string' }, { type: 'string' }] })
		expect(calls).toBe(0)
		expect(() => appended.step(' review ', child, (b) => b.literal('Review'))).toThrow(TypeError)
		expect(() => original.step('review', appended, (b) => b.literal('Review'))).not.toThrow()
		expect(
			'step' in
				Node.from({ input: v.string(), output: v.string(), run: () => ({ status: 'success', value: '' }) }),
		).toBe(false)
	})

	it('exposes complete immutable sequences and sequence-only composition capabilities', () => {
		const sequence = Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal(true) })
		const child = Node.from({
			input: v.object({ title: v.string() }),
			output: v.number(),
			error: v.string(),
			run: () => ({ status: 'success', value: 1 }),
		})
		const changed = sequence.returns(v.string(), (b) => b.literal('done'))
		const appended = changed.step('review', child, (b) => b.literal({ title: 'Draft' }))
		const source = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: '' }),
		})
		expectTypeOf<NodeChannels<typeof sequence>['input']>().toEqualTypeOf<string>()
		expectTypeOf<NodeChannels<typeof sequence>['output']>().toEqualTypeOf<boolean>()
		expectTypeOf<NodeChannels<typeof appended>['input']>().toEqualTypeOf<string>()
		expectTypeOf<NodeChannels<typeof appended>['output']>().toEqualTypeOf<string>()
		expectTypeOf<NodeChannels<typeof appended>['error']>().toEqualTypeOf<string>()
		expectTypeOf<NodeChannels<typeof appended>['stages']['steps']['review']>().toEqualTypeOf<{
			input: { title: string }
			output: number
		}>()
		expectTypeOf<IsSequence<typeof sequence>>().toEqualTypeOf<true>()
		expectTypeOf<IsSequence<typeof source>>().toEqualTypeOf<false>()
		expect(source).toBeInstanceOf(Node)
		expect(nodeDefinition(source).finalizer).toBeUndefined()
		expect(nodeDefinition(source).publicOutput).toBe(nodeDefinition(source).output)
		expectTypeOf<NodeChannels<typeof sequence>['stages']['initialOutput']>().toEqualTypeOf<string>()
		expectTypeOf<NodeChannels<typeof sequence>['stages']['preparation']>().toEqualTypeOf<string | undefined>()
		expectTypeOf<NodeChannels<typeof sequence>['stages']['address']>().toEqualTypeOf<{
			continuation: never
			finalizer: true
			steps: never
		}>()
		expect(nodeDefinition(sequence).steps).toEqual([])
		expect(nodeDefinition(sequence).publicOutput.schema).toEqual({ type: 'boolean' })
		expect(nodeDefinition(sequence).finalizer).not.toBe(nodeDefinition(changed).finalizer)
		const checkedOnly = (unavailable: Binding<boolean, { input: number }>) => {
			// @ts-expect-error authored Nodes cannot append sequence steps
			void child.step
			// @ts-expect-error authored Nodes cannot replace a sequence return
			void child.returns
			// @ts-expect-error sequence output rejects incompatible return Binding
			Node.sequence({ input: v.string(), output: v.boolean(), returns: (b) => b.literal('not boolean') })
			// @ts-expect-error sequence requires a Binding factory
			Node.sequence({ input: v.string(), output: v.boolean(), returns: 'not a Binding' })
			// @ts-expect-error custom Binding requires incompatible input
			Node.sequence({ input: v.string(), output: v.boolean(), returns: () => unavailable })
			// @ts-expect-error supplied undefined is not an omitted input contract
			Node.sequence({ input: undefined, output: v.boolean(), returns: (b) => b.literal(true) })
			// @ts-expect-error sequence requires its output contract
			Node.sequence({ input: v.string(), returns: (b) => b.literal(true) })
			// @ts-expect-error sequence requires its final return Binding
			Node.sequence({ input: v.string(), output: v.boolean() })
			// @ts-expect-error appended child input is inferred independently
			sequence.step('review', child, (b) => b.literal('not an object'))
			// @ts-expect-error output replacement rejects incompatible return Binding
			sequence.returns(v.number(), (b) => b.literal('not a number'))
			// @ts-expect-error custom return requires incompatible input
			sequence.returns(v.boolean(), () => unavailable)
			// @ts-expect-error authored Node construction is nonpublic
			new Node(nodeDefinition(source), constructionToken)
			// @ts-expect-error sequence construction is nonpublic
			new Sequence(nodeDefinition(sequence), constructionToken)
			Node.sequence({
				input: v.string(),
				output: v.boolean(),
				returns: () => Binding.literal(true),
				// @ts-expect-error sequence callbacks are forbidden
				run: () => ({ status: 'success', value: true }),
			})
			// @ts-expect-error predeclared authored callbacks are also forbidden
			Node.sequence({
				...nodeDefinition(source),
				input: v.string(),
				output: v.string(),
				returns: () => Binding.literal('done'),
			})
			void appended
		}
		expectTypeOf(checkedOnly).toBeFunction()
	})

	it('rejects authored callbacks in sequence definitions before invoking them', async () => {
		const { Binding } = await import('../binding')
		let calls = 0
		const sequence = (definition: unknown): unknown => Reflect.apply(Node.sequence, Node, [definition])
		expect(() =>
			sequence({
				input: v.string(),
				output: v.string(),
				returns: () => Binding.literal('done'),
				run: () => {
					calls += 1
					return { status: 'success', value: 'done' }
				},
			}),
		).toThrow(TypeError)
		expect(calls).toBe(0)
	})

	it('rejects incomplete sequence factories and raw construction without executing Pipes', () => {
		let transformations = 0
		const contract = v.string().pipe((value) => {
			transformations += 1
			return value.trim()
		})
		const definition = { input: contract, output: contract, returns: () => Binding.literal('done') }
		const sequenceUnknown = (value: unknown): unknown => Reflect.apply(Node.sequence, Node, [value])
		const sequence = Node.sequence(definition)
		expect(nodeDefinition(sequence).input.schema).toEqual({ type: 'string' })
		expect(nodeDefinition(sequence).publicOutput.schema).toEqual({ type: 'string' })
		for (const malformed of [null, undefined, 'not a definition', {}, { ...definition, run: undefined }])
			expect(() => sequenceUnknown(malformed)).toThrow(TypeError)
		const malformedValues: readonly unknown[] = [undefined, null, {}, Object.create(Binding.prototype)]
		for (const field of ['input', 'output', 'returns']) {
			const missing: Record<string, unknown> = { ...definition }
			delete missing[field]
			if (field === 'input') expect(sequenceUnknown(missing)).toBeInstanceOf(Node)
			else expect(() => sequenceUnknown(missing)).toThrow(TypeError)
			for (const value of malformedValues)
				expect(() => sequenceUnknown({ ...definition, [field]: value })).toThrow(TypeError)
		}
		const invalid = v.define<string, string>(() => '', { schema: () => ({ type: 'string', minLenght: 1 }) })
		for (const field of ['input', 'output'])
			expect(() => sequenceUnknown({ ...definition, [field]: invalid })).toThrow(TypeError)
		for (const constructor of [Node, Sequence])
			expect((): unknown => Reflect.construct(constructor, [nodeDefinition(sequence), Symbol()])).toThrow(
				TypeError,
			)
		const authored = Node.from({
			input: contract,
			output: contract,
			run: () => ({ status: 'success', value: 'done' }),
		})
		const step: unknown = Reflect.get(sequence, 'step')
		const returns: unknown = Reflect.get(sequence, 'returns')
		if (typeof step !== 'function' || typeof returns !== 'function') throw new Error('Expected Sequence methods')
		for (const receiver of [authored, {}, Object.create(Sequence.prototype)]) {
			expect((): unknown =>
				Reflect.apply(step, receiver, ['child', authored, () => Binding.literal('input')]),
			).toThrow(TypeError)
			expect((): unknown => Reflect.apply(returns, receiver, [contract, () => Binding.literal('done')])).toThrow(
				TypeError,
			)
		}
		expect(transformations).toBe(0)
	})

	it('rejects forged children and Bindings and compiles return contracts immediately', async () => {
		const { Binding } = await import('../binding')
		const node = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('Draft') })
		const child = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => ({ status: 'success', value: 'Draft' }),
		})
		const step = (id: unknown, selected: unknown, binding: unknown): unknown =>
			Reflect.apply(node.step.bind(node), node, [id, selected, binding])
		for (const id of ['', ' ', 1, null])
			expect((): unknown => step(id, child, () => Binding.literal('Draft'))).toThrow(TypeError)
		for (const selected of [null, {}, Object.create(Node.prototype)])
			expect((): unknown => step('review', selected, () => Binding.literal('Draft'))).toThrow(TypeError)
		for (const binding of [
			undefined,
			null,
			{},
			{ bind: 'literal', value: 'Draft' },
			() => 'Draft',
			Object.create(Binding.prototype),
		]) {
			expect((): unknown => step('review', child, binding)).toThrow(TypeError)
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
				Reflect.apply(node.returns.bind(node), node, [contract, () => Binding.literal('Draft')]),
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
		if (retained?.input === undefined) throw new Error('Expected declared input')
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
