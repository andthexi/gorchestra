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

		this.admit = this.admit.bind(this)
		this.prepare = this.prepare.bind(this)
		this.execute = this.execute.bind(this)
		this.fulfill = this.fulfill.bind(this)
		this.attest = this.attest.bind(this)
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
	const createAdmitContext = async (request: AdmitContext['request'] = {}): Promise<AdmitContext> => {
		const { NodeResolver } = await import('../resolution/resolver.js')
		return { resolver: new NodeResolver({ sources: {} }), request }
	}
	const createPrepareContext = async (node: Node, request: AdmitContext['request'] = {}): Promise<PrepareContext> => {
		const context = await createAdmitContext(request)
		const admit = await node.admit(context)
		if (admit.status !== 'success') throw new Error('Fixture admission failed')
		return { ...context, admit }
	}
	const createExecuteContext = async <
		Input extends Schema | undefined,
		Output extends Schema | undefined,
		Error extends Schema | undefined,
		Continuation extends Schema | undefined,
	>(
		node: Node<Input, Output, Error, Continuation>,
		request: AdmitContext['request'] = {},
		turn: ExecuteContext<Input, Continuation>['turn'] = { type: 'start' },
	): Promise<ExecuteContext<Input, Continuation>> => {
		const context = await createPrepareContext(node, request)
		const prepare = await node.prepare(context)
		if (prepare.status !== 'success') throw new Error('Fixture preparation failed')
		return {
			...context,
			prepare,
			turn,
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
	}
	const createFulfillContext = async <
		Input extends Schema | undefined,
		Output extends Schema | undefined,
		Error extends Schema | undefined,
		Continuation extends Schema | undefined,
	>(
		node: Node<Input, Output, Error, Continuation>,
		request: AdmitContext['request'] = {},
	): Promise<FulfillContext<Input, Output, Error, Continuation>> => {
		const context = await createExecuteContext(node, request)
		const execute = await node.execute(context)
		if (execute.status === 'failure') throw new Error('Fixture execution failed')
		return {
			resolver: context.resolver,
			request: context.request,
			admit: context.admit,
			prepare: context.prepare,
			execute,
		}
	}
	const createAttestContext = async <
		Input extends Schema | undefined,
		Output extends Schema | undefined,
		Error extends Schema | undefined,
		Continuation extends Schema | undefined,
	>(
		node: Node<Input, Output, Error, Continuation>,
		request: AdmitContext['request'] = {},
	): Promise<AttestContext<Input, Output, Error, Continuation>> => {
		const context = await createFulfillContext(node, request)
		const fulfill = await node.fulfill(context)
		if (fulfill.status === 'failure' || fulfill.status === 'pause')
			throw new Error('Fixture terminal fulfillment failed')
		return { ...context, fulfill }
	}

	it('retains full Schema inference through all five lifecycle stages', async () => {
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
		const context = await createAttestContext(node, { input: 12 })
		expect(context.admit).toEqual({ status: 'success', input: 12 })
		expect(context.prepare).toEqual({ status: 'success', input: 12 })
		expect(context.execute).toEqual({ status: 'success', value: 12 })
		expect(context.fulfill).toEqual({ status: 'success', value: 12 })
		expect(await node.attest(context)).toBe(context.fulfill)
		expect(executions).toBe(1)
	})

	it('preserves original input presence and identity in uncontracted admission', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const absent = await createAdmitContext()
		expect(await node.admit(absent)).toStrictEqual({ status: 'success' })
		const explicit = await createAdmitContext({ input: undefined })
		expect(await node.admit(explicit)).toStrictEqual({ status: 'success', input: undefined })
		const value = { text: 'raw', extra: undefined }
		const context = await createAdmitContext({ input: value })
		const result = await node.admit(context)
		if (result.status !== 'success') throw new Error('Expected admission passthrough')
		expect(result.input).toBe(value)
		expect(context.request.input).toBe(value)
	})

	it('keeps caller admission, Node preparation and attestation projections separate', async () => {
		const node = Node.from({
			input: s.object({ text: s.string(), label: s.default(s.string(), 'prepared') }),
			output: s.object({ text: s.string(), label: s.string() }),
			run: (context) => ({ status: 'success', value: context.getInput() }),
		})
		const initial = await createAdmitContext()
		const contract = NodeContract.from(initial.resolver, {
			input: s.object({ text: s.string() }),
			output: s.object({ text: s.string() }),
		})
		const raw = { text: 'raw', extra: 'original' }
		const request = contract.call({ source: 'local', package: 'pkg', version: 'v1', node: 'entry' }, raw)
		const context = await createAttestContext(node, request)
		expect(context.request.input).toBe(raw)
		expect(context.admit).toEqual({ status: 'success', input: { text: 'raw' } })
		expect(context.prepare.input).toEqual({ text: 'raw', label: 'prepared' })
		const canonical = context.fulfill
		expect(canonical).toEqual({ status: 'success', value: { text: 'raw', label: 'prepared' } })
		expect(await node.attest(context)).toEqual({ status: 'success', value: { text: 'raw' } })
		expect(context.fulfill).toBe(canonical)
		expect(canonical).toEqual({ status: 'success', value: { text: 'raw', label: 'prepared' } })
		expect(raw).toEqual({ text: 'raw', extra: 'original' })
	})

	it('rejects caller input before Node preparation or authored execution', async () => {
		const input = s.number()
		const ownValidation = vi.spyOn(input, 'validateAsync')
		let executions = 0
		const node = Node.from({
			input,
			run: () => {
				executions += 1
				return { status: 'success' }
			},
		})
		const context = await createAdmitContext({ contract: { input: s.string().describe() }, input: 42 })
		expect(await node.admit(context)).toMatchObject({
			status: 'failure',
			error: { code: 'validation', errors: [{ path: [], messages: ['is not a string'] }] },
		})
		expect(ownValidation).not.toHaveBeenCalled()
		expect(executions).toBe(0)
	})

	it('distinguishes omitted caller input from absent caller contract', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const request of [{ contract: {} }, { contract: {}, input: undefined }])
			expect(await node.admit(await createAdmitContext(request))).toStrictEqual({
				status: 'success',
				input: undefined,
			})
		expect(await node.admit(await createAdmitContext({ contract: {}, input: 'concrete' }))).toMatchObject({
			status: 'failure',
			error: { code: 'validation' },
		})
		expect(await node.admit(await createAdmitContext({ input: 'concrete' }))).toEqual({
			status: 'success',
			input: 'concrete',
		})
	})

	it('forwards authoritative input validation without authored work or synchronous dispatch', async () => {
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
		const context = await createPrepareContext(node, { input: raw })
		expectTypeOf<Parameters<typeof node.prepare>>().toEqualTypeOf<[context: PrepareContext]>()
		const operation = node.prepare(context)
		expect(operation).toBeInstanceOf(Promise)
		const prepared = await operation
		const invocation = validation.mock.results[0]
		if (invocation?.type !== 'return') throw new Error('Expected input validation')
		const validated = await invocation.value
		if (!validated.valid || prepared.status !== 'success') throw new Error('Expected input projection')
		expect(prepared.input).toBe(validated.value)
		expect(prepared.input).toEqual({ text: 'default' })
		expect(context.admit.input).toBe(raw)
		expect(context.request.input).toBe(raw)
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
		const prepared = await node.prepare(await createPrepareContext(node, { input: 42 }))
		const invocation = validation.mock.results[0]
		if (invocation?.type !== 'return') throw new Error('Expected input validation')
		const validated = await invocation.value
		if (validated.valid || prepared.status !== 'failure' || prepared.error.code !== 'validation')
			throw new Error('Expected preparation rejection')
		expect(prepared.error.errors).toBe(validated.error.errors)
		expect(executions).toBe(0)
	})

	it('normalizes missing and explicit undefined inputs and rejects omitted-channel data', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		for (const request of [{}, { input: undefined }])
			expect(await node.prepare(await createPrepareContext(node, request))).toStrictEqual({
				status: 'success',
				input: undefined,
			})
		for (const input of [null, 'concrete'])
			expect(await node.prepare(await createPrepareContext(node, { input }))).toMatchObject({
				status: 'failure',
				error: { code: 'validation' },
			})
		const declared = Node.from({ input: s.undefined(), run: () => ({ status: 'success' }) })
		for (const request of [{}, { input: undefined }])
			expect(await declared.prepare(await createPrepareContext(declared, request))).toStrictEqual({
				status: 'success',
				input: undefined,
			})
	})

	it('builds the narrow run view from prepared input, direct turn and scoped lookup', async () => {
		const input = s.object({ text: s.string(), label: s.default(s.string(), 'prepared') })
		const continuation = s.string()
		const child = { ok: true as const, value: { status: 'pending' as const } }
		const keys: string[] = []
		let context: ExecuteContext<typeof input, typeof continuation>
		const node = Node.from({
			input,
			output: s.string(),
			continuation,
			run: async (supplied) => {
				expectTypeOf(supplied).toEqualTypeOf<RunContext<typeof input, typeof continuation>>()
				expect(supplied.getInput()).toBe(context.prepare.input)
				expect(supplied.getInput()).toEqual({ text: 'raw', label: 'prepared' })
				expect(supplied.getTurn()).toBe(context.turn)
				expect(Object.keys(supplied)).toEqual(['getInput', 'getTurn', 'getChildOutcome'])
				expect(await supplied.getChildOutcome<undefined, undefined, undefined>('tool')).toBe(child)
				return outcome
			},
		})
		const base = await createAdmitContext()
		const contract = NodeContract.from(base.resolver, { input: s.object({ text: s.string() }) })
		const rawInput = { text: 'raw', extra: 'original' }
		const request = contract.call({ source: 'local', package: 'pkg', version: 'v1', node: 'entry' }, rawInput)
		context = await createExecuteContext(node, request, { type: 'resume', continuation: 'previous' })
		context = {
			...context,
			getChildOutcome: function (this: typeof context, key) {
				expect(this).toBe(context)
				keys.push(key)
				return Promise.resolve(child)
			},
		}
		const outcome = { status: 'success' as const, value: 'raw' }
		const operation = node.execute(context)
		expect(operation).toBeInstanceOf(Promise)
		expect(await operation).toBe(outcome)
		expect(context.admit.input).toEqual({ text: 'raw' })
		expect(keys).toEqual(['tool'])
	})

	it('preserves scoped lookup failures in the run view', async () => {
		const failure = { ok: false as const, error: { type: 'claim-lost' as const } }
		const node = Node.from({
			run: async (supplied) => {
				expect(await supplied.getChildOutcome<undefined, undefined, undefined>('tool')).toBe(failure)
				return { status: 'success' }
			},
		})
		const context = await createExecuteContext(node)
		expect(await node.execute({ ...context, getChildOutcome: () => Promise.resolve(failure) })).toEqual({
			status: 'success',
		})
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
			expect(await node.execute(await createExecuteContext(node))).toEqual({
				status: 'failure',
				error: { code: 'execution', phase: 'execute' },
			})
		}
	})

	it('uses authoritative output, error and continuation projections without replaying run', async () => {
		const payload = s.object({ text: s.default(s.string(), 'projected') })
		const validation = vi.spyOn(payload, 'validateAsync')
		const synchronous = vi.spyOn(payload, 'validate')
		let executions = 0
		const node = Node.from({
			output: payload,
			error: payload,
			continuation: payload,
			run: () => {
				executions += 1
				return { status: 'success', value: { text: 'authored' } }
			},
		})
		const context = await createFulfillContext(node)
		const raw = { status: 'success', value: {} }
		Reflect.set(context, 'execute', raw)
		const operation = node.fulfill(context)
		expect(operation).toBeInstanceOf(Promise)
		const success = await operation
		const invocation = validation.mock.results[0]
		if (invocation?.type !== 'return') throw new Error('Expected output validation')
		const validated = await invocation.value
		if (!validated.valid || success.status !== 'success') throw new Error('Expected fulfilled output')
		expect(success.value).toBe(validated.value)
		expect(success.value).toEqual({ text: 'projected' })
		Reflect.set(context, 'execute', { status: 'error', error: {} })
		expect(await node.fulfill(context)).toEqual({ status: 'error', error: { text: 'projected' } })
		Reflect.set(context, 'execute', { status: 'pause', pause: { type: 'wait' }, continuation: {} })
		expect(await node.fulfill(context)).toEqual({
			status: 'pause',
			pause: { type: 'wait' },
			continuation: { text: 'projected' },
		})
		expect(raw).toEqual({ status: 'success', value: {} })
		expect(validation).toHaveBeenCalledTimes(3)
		expect(synchronous).not.toHaveBeenCalled()
		expect(executions).toBe(1)
	})

	it('reports fulfillment rejection for untyped or forged payloads', async () => {
		const node = Node.from({
			output: s.string(),
			error: s.string(),
			continuation: s.string(),
			run: () => ({ status: 'success', value: 'authored' }),
		})
		const context = await createFulfillContext(node)
		for (const [outcome, path] of [
			[{ status: 'success', value: 42 }, ['value']],
			[{ status: 'error', error: 42 }, ['error']],
			[{ status: 'pause', pause: { type: 'wait' }, continuation: 42 }, ['continuation']],
		] as const) {
			Reflect.set(context, 'execute', outcome)
			expect(await node.fulfill(context)).toEqual({
				status: 'failure',
				error: { code: 'validation', errors: [{ path, messages: ['is not a string'] }] },
			})
		}
	})

	it('normalizes payloadless outcomes while keeping raw outcomes unchanged', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const context = await createFulfillContext(node)
		for (const [raw, normalized] of [
			[{ status: 'success' }, { status: 'success', value: undefined }],
			[
				{ status: 'success', value: undefined },
				{ status: 'success', value: undefined },
			],
			[{ status: 'error' }, { status: 'error', error: undefined }],
			[
				{ status: 'error', error: undefined },
				{ status: 'error', error: undefined },
			],
			[
				{ status: 'pause', pause: { type: 'wait' } },
				{ status: 'pause', pause: { type: 'wait' }, continuation: undefined },
			],
			[
				{ status: 'pause', pause: { type: 'wait' }, continuation: undefined },
				{ status: 'pause', pause: { type: 'wait' }, continuation: undefined },
			],
		] as const) {
			const keys = Object.keys(raw)
			Reflect.set(context, 'execute', raw)
			expect(await node.fulfill(context)).toStrictEqual(normalized)
			expect(context.execute).toBe(raw)
			expect(Object.keys(raw)).toEqual(keys)
		}
	})

	it('rejects concrete output, error and continuation when their Schemas are omitted', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const context = await createFulfillContext(node)
		for (const outcome of [
			{ status: 'success', value: 'concrete' },
			{ status: 'error', error: null },
			{ status: 'pause', pause: { type: 'wait' }, continuation: 42 },
		]) {
			Reflect.set(context, 'execute', outcome)
			expect(await node.fulfill(context)).toMatchObject({ status: 'failure', error: { code: 'validation' } })
		}
	})

	it('normalizes missing fields for explicitly supplied Undefined Schemas', async () => {
		const payload = s.undefined()
		const node = Node.from({
			output: payload,
			error: payload,
			continuation: payload,
			run: () => ({ status: 'success', value: undefined }),
		})
		const context = await createFulfillContext(node)
		for (const [outcome, normalized] of [
			[{ status: 'success' }, { status: 'success', value: undefined }],
			[{ status: 'error' }, { status: 'error', error: undefined }],
			[
				{ status: 'pause', pause: { type: 'wait' } },
				{ status: 'pause', pause: { type: 'wait' }, continuation: undefined },
			],
		] as const) {
			Reflect.set(context, 'execute', outcome)
			expect(await node.fulfill(context)).toStrictEqual(normalized)
		}
	})

	it('fulfills pauses without a continuation declaration and executes explicit payloadless resume', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const context = await createFulfillContext(node)
		for (const pause of [
			{ type: 'wait' },
			{ type: 'schedule', duration: 1 },
			{
				type: 'call',
				children: { tool: { node: { source: 'local', package: 'pkg', node: 'entry' }, contract: {} } },
			},
		]) {
			Reflect.set(context, 'execute', { status: 'pause', pause })
			expect(await node.fulfill(context)).toMatchObject({ status: 'pause', pause, continuation: undefined })
		}
		const resume = Node.from({
			run: (supplied) => {
				expect(supplied.getTurn()).toEqual({ type: 'resume' })
				return { status: 'success' }
			},
		})
		expect(await resume.execute(await createExecuteContext(resume, {}, { type: 'resume' }))).toEqual({
			status: 'success',
		})
	})

	it('retains exact pins when fulfilling child-call requests', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const context = await createFulfillContext(node)
		const pin = { source: 'local', package: 'pkg', node: 'entry', version: 'v1' }
		const raw = {
			status: 'pause',
			pause: { type: 'call', children: { tool: { node: pin, contract: {} } } },
		}
		Reflect.set(context, 'execute', raw)
		const fulfilled = await node.fulfill(context)
		if (fulfilled.status !== 'pause' || fulfilled.pause.type !== 'call')
			throw new Error('Expected fulfilled child call')
		expect(fulfilled.pause.children.tool?.node).toStrictEqual(pin)
		expect(context.execute).toBe(raw)
		expect(raw.pause.children.tool.node).toBe(pin)
	})

	it('rejects malformed outcomes and unsupported pause data', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const context = await createFulfillContext(node)
		for (const outcome of [
			null,
			{ status: 'unknown' },
			{ status: 'pause' },
			{ status: 'pause', pause: { type: 'unsupported' } },
			{ status: 'pause', pause: { type: 'schedule', duration: 0 } },
		]) {
			Reflect.set(context, 'execute', outcome)
			expect(await node.fulfill(context)).toMatchObject({ status: 'failure' })
		}
	})

	it('projects unexpected outer outcome fields without changing raw evidence', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const context = await createFulfillContext(node)
		const raw = { status: 'success', unexpected: true }
		Reflect.set(context, 'execute', raw)
		expect(await node.fulfill(context)).toStrictEqual({ status: 'success', value: undefined })
		expect(context.execute).toBe(raw)
		expect(raw).toStrictEqual({ status: 'success', unexpected: true })
	})

	it('passes uncontracted terminal fulfillment through attestation unchanged', async () => {
		const node = Node.from({
			output: s.string(),
			error: s.string(),
			run: () => ({ status: 'error', error: 'domain' }),
		})
		const context = await createAttestContext(node)
		expect(await node.attest(context)).toBe(context.fulfill)
		expect(context.fulfill).toEqual({ status: 'error', error: 'domain' })
	})

	it('validates caller domain-error projections at attestation', async () => {
		const node = Node.from({
			error: s.object({ message: s.string(), code: s.number() }),
			run: () => ({ status: 'error', error: { message: 'domain', code: 42 } }),
		})
		const context = await createAttestContext(node, {
			contract: { error: s.object({ message: s.string() }).describe() },
		})
		expect(await node.attest(context)).toEqual({ status: 'error', error: { message: 'domain' } })
		expect(context.fulfill).toEqual({ status: 'error', error: { message: 'domain', code: 42 } })
	})

	it('keeps caller-contract rejection separate from a successful producer fulfillment', async () => {
		const node = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'producer' }) })
		for (const contract of [{ output: s.number().describe() }, {}]) {
			const context = await createAttestContext(node, { contract })
			expect(await node.attest(context)).toMatchObject({ status: 'failure', error: { code: 'validation' } })
			expect(context.fulfill).toEqual({ status: 'success', value: 'producer' })
		}
	})

	it('attests normalized payloadless outcomes under an omitted caller channel', async () => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const context = await createAttestContext(node, { contract: {} })
		expect(await node.attest(context)).toStrictEqual({ status: 'success', value: undefined })
	})

	it('attributes restoration and validator exceptions to their owning stages', async () => {
		const expected = new Error('private validator detail')
		const node = Node.from({
			input: s.object({ text: s.string() }),
			output: s.string(),
			run: () => ({ status: 'success', value: 'authored' }),
		})
		expect(await node.admit(await createAdmitContext({ contract: { input: { type: 'unregistered' } } }))).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'admit' },
		})
		const raw = Object.defineProperty({}, 'text', {
			enumerable: true,
			get: () => {
				throw expected
			},
		})
		expect(await node.prepare(await createPrepareContext(node, { input: raw }))).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'prepare' },
		})
		const output = Object.defineProperty({ status: 'success' }, 'value', {
			enumerable: true,
			get: () => {
				throw expected
			},
		})
		const valid = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'authored' }) })
		const context = await createFulfillContext(valid)
		Reflect.set(context, 'execute', output)
		expect(await valid.fulfill(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'fulfill' },
		})
		const opaque = Object.defineProperty({}, 'text', {
			enumerable: true,
			get: () => {
				throw expected
			},
		})
		const producer = Node.from({ output: s.unknown(), run: () => ({ status: 'success', value: opaque }) })
		const attest = await createAttestContext(producer, {
			contract: { output: s.object({ text: s.string() }).describe() },
		})
		expect(await producer.attest(attest)).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'attest' },
		})
	})

	it('keeps lifecycle phases usable as detached functions', async () => {
		const node = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'authored' }) })
		const context = await createAttestContext(node)
		const admit = { resolver: context.resolver, request: context.request }
		const prepare = { ...admit, admit: context.admit }
		const execute = {
			...prepare,
			prepare: context.prepare,
			turn: { type: 'start' as const },
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		const fulfill = { ...prepare, prepare: context.prepare, execute: context.execute }
		const results = await Promise.all([
			node.admit.bind(undefined)(admit),
			node.prepare.bind(undefined)(prepare),
			node.execute.bind(undefined)(execute),
			node.fulfill.bind(undefined)(fulfill),
			node.attest.bind(undefined)(context),
		])
		expect(results).toEqual([
			{ status: 'success' },
			{ status: 'success', input: undefined },
			{ status: 'success', value: 'authored' },
			{ status: 'success', value: 'authored' },
			{ status: 'success', value: 'authored' },
		])
	})
}
