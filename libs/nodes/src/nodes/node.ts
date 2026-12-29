import type { Schema } from '@gorchestra/schema-language'
import { s } from '@gorchestra/schema-language'

import type { MaybePromise } from '../types'
import type {
	AdmitContext,
	AdmitResult,
	AttestContext,
	AttestResult,
	ExecuteContext,
	ExecuteResult,
	ExecuteSuccess,
	FulfillContext,
	FulfillResult,
	FulfillSuccess,
	PrepareContext,
	PrepareResult,
	PrepareSuccess,
	RunContext,
} from './context.js'
import { NodeContract } from './contract'
import type { NodeOutcome } from './outcomes'
import { pauseSchema } from './outcomes'
import type { ContractDefinitionSchema, ContractDefintions } from './types'

type NodeDefinition<
	Definition extends ContractDefintions<['input', 'output', 'error', 'continuation']> = ContractDefintions<
		['input', 'output', 'error', 'continuation']
	>,
> = {
	run: (
		context: RunContext<
			ContractDefinitionSchema<Definition, 'input'>,
			ContractDefinitionSchema<Definition, 'continuation'>
		>,
	) => MaybePromise<
		NodeOutcome<
			ContractDefinitionSchema<Definition, 'output'>,
			ContractDefinitionSchema<Definition, 'error'>,
			ContractDefinitionSchema<Definition, 'continuation'>
		>
	>
}

export class Node<
	Input extends Schema | undefined = Schema | undefined,
	Output extends Schema | undefined = Schema | undefined,
	Error extends Schema | undefined = Schema | undefined,
	Continuation extends Schema | undefined = Schema | undefined,
> {
	readonly #input: Input
	readonly #output: Output
	readonly #error: Error
	readonly #continuation: Continuation
	readonly #run: (context: never) => unknown

	private constructor(
		definition: ContractDefintions<['input', 'output', 'error', 'continuation']> & {
			run: (context: RunContext<Input, Continuation>) => MaybePromise<NodeOutcome<Output, Error, Continuation>>
		},
	) {
		this.#input = definition.input as Input
		this.#output = definition.output as Output
		this.#error = definition.error as Error
		this.#continuation = definition.continuation as Continuation
		this.#run = definition.run
	}

	static from<Definition extends ContractDefintions<['input', 'output', 'error', 'continuation']> & { run: unknown }>(
		definition: {
			[Key in keyof Definition]: Definition[Key]
		} & NodeDefinition<NoInfer<Definition>>,
	) {
		return new Node<
			ContractDefinitionSchema<Definition, 'input'>,
			ContractDefinitionSchema<Definition, 'output'>,
			ContractDefinitionSchema<Definition, 'error'>,
			ContractDefinitionSchema<Definition, 'continuation'>
		>(definition)
	}

	async admit(context: AdmitContext): Promise<AdmitResult> {
		try {
			if (context.request.contract === undefined)
				return Object.hasOwn(context.request, 'input')
					? { status: 'success', input: context.request.input }
					: { status: 'success' }
			const contract = NodeContract.restore(context.resolver, context.request.contract)
			const schema = contract.input ?? s.undefined()
			const result = await schema.validateAsync(context.request.input)
			if (!result.valid)
				return {
					status: 'failure',
					error: { code: 'validation', errors: result.error.errors },
				}
			return { status: 'success', input: result.value }
		} catch {
			return { status: 'failure', error: { code: 'execution', phase: 'admit' } }
		}
	}

	async prepare(context: PrepareContext): Promise<PrepareResult<Input>> {
		try {
			const schema = this.#input ?? s.undefined()
			const result = await schema.validateAsync(context.admit.input)
			if (!result.valid)
				return {
					status: 'failure',
					error: { code: 'validation', errors: result.error.errors },
				}
			return { status: 'success', input: result.value } as PrepareSuccess<Input>
		} catch {
			return { status: 'failure', error: { code: 'execution', phase: 'prepare' } }
		}
	}

	async execute(context: ExecuteContext<Input, Continuation>): Promise<ExecuteResult<Output, Error, Continuation>> {
		try {
			const runContext: RunContext<Input, Continuation> = {
				getInput: () => context.prepare.input,
				getTurn: () => context.turn,
				getChildOutcome: <ChildInput, ChildOutput, ChildError>(key: string) =>
					context.getChildOutcome<ChildInput, ChildOutput, ChildError>(key),
			}
			return (await Reflect.apply(this.#run, this, [runContext])) as ExecuteSuccess<Output, Error, Continuation>
		} catch {
			return { status: 'failure', error: { code: 'execution', phase: 'execute' } }
		}
	}

	async fulfill(
		context: FulfillContext<Input, Output, Error, Continuation>,
	): Promise<FulfillResult<Output, Error, Continuation>> {
		try {
			const result = await s
				.discriminate('status', {
					success: s.object({ status: s.is('success'), value: this.#output ?? s.undefined() }),
					error: s.object({ status: s.is('error'), error: this.#error ?? s.undefined() }),
					pause: s.object({
						status: s.is('pause'),
						pause: pauseSchema,
						continuation: this.#continuation ?? s.undefined(),
					}),
				})
				.validateAsync(context.execute)

			if (!result.valid) return { status: 'failure', error: { code: 'validation', errors: result.error.errors } }
			return result.value as FulfillSuccess<Output, Error, Continuation>
		} catch {
			return { status: 'failure', error: { code: 'execution', phase: 'fulfill' } }
		}
	}

	async attest(context: AttestContext<Input, Output, Error, Continuation>): Promise<AttestResult> {
		try {
			if (context.request.contract === undefined) return context.fulfill
			const contract = NodeContract.restore(context.resolver, context.request.contract)
			const result = await s
				.discriminate('status', {
					success: s.object({ status: s.is('success'), value: contract.output ?? s.undefined() }),
					error: s.object({ status: s.is('error'), error: contract.error ?? s.undefined() }),
				})
				.validateAsync(context.fulfill)
			if (!result.valid)
				return {
					status: 'failure',
					error: { code: 'validation', errors: result.error.errors },
				}
			return result.value
		} catch {
			return { status: 'failure', error: { code: 'execution', phase: 'attest' } }
		}
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it, vi } = import.meta.vitest
	const createContext = <Value>(input: Value) => ({
		request: { input },
		admit: { status: 'success' as const, input },
		prepare: { status: 'success' as const, input },
		turn: { type: 'start' as const },
		getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
	})

	it('retains full Schema types and executes with the established prepared value', async () => {
		const input = s.number()
		const output = s.number()
		let executions = 0
		const node = Node.from({
			input,
			output,
			run: (context) => {
				expectTypeOf(context.getInput()).toEqualTypeOf<number>()
				expect(context.getInput()).toBe(12)
				executions += 1
				return { status: 'success', value: 12 }
			},
		})
		expectTypeOf(node).toEqualTypeOf<Node<typeof input, typeof output, undefined, undefined>>()
		const broad: Node = node
		expect(broad).toBe(node)
		const prepared = await node.prepare(12)
		if (prepared.status !== 'success') throw new Error('Expected preparation')
		expect(prepared.input).toBe(12)
		const raw = await node.execute(createContext(prepared.input))
		expect(await node.fulfill(raw)).toEqual({ status: 'success', value: 12 })
		expect(executions).toBe(1)
	})

	it('forwards the authoritative input projection through validateAsync without running authored work', async () => {
		const input = s.object({ text: s.default(s.string(), 'default') })
		const validation = vi.spyOn(input, 'validateAsync')
		const synchronous = vi.spyOn(input, 'validate')
		let executions = 0
		const node = Node.from({
			input,
			run: () => {
				executions += 1
				return { status: 'success' }
			},
		})
		const raw = {}
		const operation = node.prepare(raw)
		expect(operation).toBeInstanceOf(Promise)
		const prepared = await operation
		const invocation = validation.mock.results[0]
		if (invocation?.type !== 'return') throw new Error('Expected input validation')
		const validated = await invocation.value
		if (!validated.valid || prepared.status !== 'success') throw new Error('Expected input projection')
		expect(prepared.input).toBe(validated.value)
		expect(prepared.input).toEqual({ text: 'default' })
		expect(raw).toEqual({})
		expect(validation).toHaveBeenCalledExactlyOnceWith(raw)
		expect(synchronous).not.toHaveBeenCalled()
		expect(executions).toBe(0)
	})

	it('forwards the exact native input rejection without invoking run', async () => {
		const input = s.string()
		const validation = vi.spyOn(input, 'validateAsync')
		let executions = 0
		const node = Node.from({
			input,
			run: () => {
				executions += 1
				return { status: 'success' }
			},
		})
		const prepared = await node.prepare(42)
		const invocation = validation.mock.results[0]
		if (invocation?.type !== 'return') throw new Error('Expected input validation')
		const validated = await invocation.value
		if (validated.valid || prepared.status !== 'failure' || prepared.error.code !== 'validation')
			throw new Error('Expected preparation rejection')
		expect(prepared.error.errors).toBe(validated.error.errors)
		expect(executions).toBe(0)
	})

	it('preserves missing versus own-undefined input for an omitted input Schema', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		expectTypeOf<Parameters<typeof node.prepare>>().toEqualTypeOf<[input?: undefined]>()
		const absent = await node.prepare()
		const explicit = await node.prepare(undefined)
		expect(absent).toEqual({ status: 'success' })
		expect(Object.hasOwn(absent, 'input')).toBe(false)
		expect(explicit).toMatchObject({ status: 'success' })
		expect(Object.hasOwn(explicit, 'input')).toBe(true)
	})

	it('rejects concrete input when its Schema is omitted', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const value of [null, 'concrete']) {
			const result: unknown = await Reflect.apply(node.prepare.bind(node), undefined, [value])
			expect(result).toMatchObject({ status: 'failure', error: { code: 'validation' } })
		}
	})

	it('requires an input argument even when the supplied Schema admits undefined', async () => {
		const input = s.optional(s.in([]))
		const node = Node.from({ input, run: () => ({ status: 'success' }) })
		expectTypeOf<Parameters<typeof node.prepare>>().toEqualTypeOf<[input: unknown]>()
		const missing: unknown = await Reflect.apply(node.prepare.bind(node), undefined, [])
		expect(missing).toMatchObject({ status: 'failure', error: { code: 'validation' } })
		const explicit = await node.prepare(undefined)
		expect(explicit).toMatchObject({ status: 'success' })
		expect(Object.hasOwn(explicit, 'input')).toBe(true)
	})

	it('builds the narrow run view from prepared input, direct turn and scoped child lookup', async () => {
		const input = s.string()
		const continuation = s.string()
		const child = { ok: true as const, value: { status: 'pending' as const } }
		const keys: string[] = []
		const context: ExecuteContext<typeof input, typeof continuation> = {
			request: { input: 'raw' },
			admit: { status: 'success', input: 'admitted' },
			prepare: { status: 'success', input: 'prepared' },
			turn: { type: 'resume', continuation: 'previous' },
			getChildOutcome: function (this: typeof context, key) {
				expect(this).toBe(context)
				keys.push(key)
				return Promise.resolve(child)
			},
		}
		const outcome = { status: 'success' as const, value: 'raw' }
		let executions = 0
		const node = Node.from({
			input,
			output: s.string(),
			continuation,
			run: async (supplied) => {
				expectTypeOf(supplied).toEqualTypeOf<RunContext<typeof input, typeof continuation>>()
				expectTypeOf(supplied.getInput()).toEqualTypeOf<string>()
				expect(supplied.getInput()).toBe('prepared')
				expect(supplied.getTurn()).toBe(context.turn)
				expect(Object.keys(supplied)).toEqual(['getInput', 'getTurn', 'getChildOutcome'])
				expect(await supplied.getChildOutcome<undefined, undefined, undefined>('tool')).toBe(child)
				executions += 1
				return outcome
			},
		})
		const operation = node.execute(context)
		expect(operation).toBeInstanceOf(Promise)
		expect(await operation).toBe(outcome)
		expect(keys).toEqual(['tool'])
		expect(executions).toBe(1)
	})

	it('preserves scoped lookup failures in the run view', async () => {
		const failure = { ok: false as const, error: { type: 'claim-lost' as const } }
		const context = createContext(undefined)
		const node = Node.from({
			run: async (supplied) => {
				expect(await supplied.getChildOutcome<undefined, undefined, undefined>('tool')).toBe(failure)
				return { status: 'success' }
			},
		})
		expect(
			await node.execute({
				...context,
				getChildOutcome: () => Promise.resolve(failure),
			}),
		).toEqual({ status: 'success' })
	})

	it('classifies authored throws and rejections as execution failures', async () => {
		const expected = new Error('private authored detail')
		for (const run of [
			() => {
				throw expected
			},
			() => Promise.reject(expected),
		]) {
			const node = Node.from({ run })
			expect(await node.execute(createContext(undefined))).toEqual({
				status: 'failure',
				error: { code: 'execution', phase: 'execute' },
			})
		}
	})

	it('uses authoritative output, domain-error and continuation projections at fulfillment', async () => {
		const payload = s.object({ text: s.default(s.string(), 'projected') })
		const validation = vi.spyOn(payload, 'validateAsync')
		const synchronous = vi.spyOn(payload, 'validate')
		const node = Node.from({
			output: payload,
			error: payload,
			continuation: payload,
			run: () => ({ status: 'success', value: { text: 'authored' } }),
		})
		const raw = { status: 'success', value: {} }
		const operation = node.fulfill(raw)
		expect(operation).toBeInstanceOf(Promise)
		const success = await operation
		const invocation = validation.mock.results[0]
		if (invocation?.type !== 'return') throw new Error('Expected output validation')
		const validated = await invocation.value
		if (!validated.valid || success.status !== 'success') throw new Error('Expected fulfilled output')
		expect(success.value).toBe(validated.value)
		expect(success.value).toEqual({ text: 'projected' })
		expect(raw).toEqual({ status: 'success', value: {} })
		expect(await node.fulfill({ status: 'error', error: {} })).toEqual({
			status: 'error',
			error: { text: 'projected' },
		})
		expect(await node.fulfill({ status: 'pause', pause: { type: 'wait' }, continuation: {} })).toEqual({
			status: 'pause',
			pause: { type: 'wait' },
			continuation: { text: 'projected' },
		})
		expect(validation).toHaveBeenCalledTimes(3)
		expect(synchronous).not.toHaveBeenCalled()
	})

	it('reports fulfillment validation failures instead of exposing rejected payloads', async () => {
		const node = Node.from({
			output: s.string(),
			error: s.string(),
			continuation: s.string(),
			run: () => ({ status: 'success', value: 'authored' }),
		})
		for (const [outcome, path] of [
			[{ status: 'success', value: 42 }, ['value']],
			[{ status: 'error', error: 42 }, ['error']],
			[{ status: 'pause', pause: { type: 'wait' }, continuation: 42 }, ['continuation']],
		] as const) {
			expect(await node.fulfill(outcome)).toEqual({
				status: 'failure',
				error: { code: 'validation', errors: [{ path, messages: ['is not a string'] }] },
			})
		}
	})

	it('allows payloadless success, domain error and pause while preserving own undefined', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const outcome of [
			{ status: 'success' },
			{ status: 'error' },
			{ status: 'pause', pause: { type: 'wait' } },
		])
			expect(await node.fulfill(outcome)).toStrictEqual(outcome)
		for (const [outcome, field] of [
			[{ status: 'success', value: undefined }, 'value'],
			[{ status: 'error', error: undefined }, 'error'],
			[{ status: 'pause', pause: { type: 'wait' }, continuation: undefined }, 'continuation'],
		] as const) {
			const result = await node.fulfill(outcome)
			expect(result.status).toBe(outcome.status)
			expect(Object.hasOwn(result, field)).toBe(true)
		}
	})

	it('rejects concrete values for omitted output, error and continuation channels', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const outcome of [
			{ status: 'success', value: 'concrete' },
			{ status: 'error', error: null },
			{ status: 'pause', pause: { type: 'wait' }, continuation: 42 },
		])
			expect(await node.fulfill(outcome)).toMatchObject({ status: 'failure', error: { code: 'validation' } })
	})

	it('requires own payload fields for supplied Schemas admitting undefined', async () => {
		const payload = s.optional(s.in([]))
		const node = Node.from({
			output: payload,
			error: payload,
			continuation: payload,
			run: () => ({ status: 'success', value: undefined }),
		})
		for (const outcome of [
			{ status: 'success' },
			{ status: 'error' },
			{ status: 'pause', pause: { type: 'wait' } },
		])
			expect(await node.fulfill(outcome)).toMatchObject({ status: 'failure', error: { code: 'validation' } })
		for (const outcome of [
			{ status: 'success', value: undefined },
			{ status: 'error', error: undefined },
			{ status: 'pause', pause: { type: 'wait' }, continuation: undefined },
		])
			expect(await node.fulfill(outcome)).toStrictEqual(outcome)
	})

	it('admits wait, schedule and child-call pauses without a continuation declaration', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const pause of [
			{ type: 'wait' },
			{ type: 'schedule', duration: 1 },
			{
				type: 'call',
				children: { tool: { node: { source: 'local', package: 'pkg', node: 'entry' }, contract: {} } },
			},
		])
			expect(await node.fulfill({ status: 'pause', pause })).toMatchObject({ status: 'pause', pause })
		const resume = Node.from({
			run: (context) => {
				expect(context.getTurn()).toEqual({ type: 'resume' })
				return { status: 'success' }
			},
		})
		const context = createContext(undefined)
		expect(await resume.execute({ ...context, turn: { type: 'resume' } })).toEqual({ status: 'success' })
	})

	it('rejects malformed outcomes, unsupported pauses and unexpected envelope fields', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const outcome of [
			null,
			{ status: 'unknown' },
			{ status: 'pause' },
			{ status: 'pause', pause: { type: 'unsupported' } },
			{ status: 'pause', pause: { type: 'schedule', duration: 0 } },
			{ status: 'success', unexpected: true },
		])
			expect(await node.fulfill(outcome)).toMatchObject({ status: 'failure' })
	})

	it('attributes unexpected validator exceptions to their owning phase', async () => {
		const expected = new Error('private validator detail')
		const input = s.object({ text: s.string() })
		const node = Node.from({ input, output: s.string(), run: () => ({ status: 'success', value: 'authored' }) })
		const raw = Object.defineProperty({}, 'text', {
			enumerable: true,
			get: () => {
				throw expected
			},
		})
		expect(await node.prepare(raw)).toEqual({ status: 'failure', error: { code: 'execution', phase: 'prepare' } })
		const outcome = Object.defineProperty({ status: 'success' }, 'value', {
			enumerable: true,
			get: () => {
				throw expected
			},
		})
		expect(await node.fulfill(outcome)).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'fulfill' },
		})
	})

	it('keeps all phases usable as detached functions', async () => {
		const node = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'authored' }) })
		const results = await Promise.all([
			node.prepare.bind(undefined)(),
			node.execute.bind(undefined)(createContext(undefined)),
			node.fulfill.bind(undefined)({ status: 'success', value: 'authored' }),
		])
		expect(results).toEqual([
			{ status: 'success' },
			{ status: 'success', value: 'authored' },
			{ status: 'success', value: 'authored' },
		])
	})
}
