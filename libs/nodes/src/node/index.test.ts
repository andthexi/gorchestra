import { s } from '@gorchestra/schema-language'
import type { Schema, SchemaValue } from '@gorchestra/schema-language'
import { expect, expectTypeOf, it, vi } from 'vitest'

import { Node } from './index.js'
import type {
	ChildOutcome,
	ExecutionContext,
	FailureDetails,
	HostExecutionContext,
	NodeOutcome,
	RawNodeOutcome,
	SettledNodeOutcome,
} from './index.js'
import type { NodeDefinition } from './types.js'

const pending = () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } })
it('passes prepared values through asynchronous phases without replaying authored behavior', async () => {
	let effects = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: (context) => {
			effects += 1
			return { status: 'success', value: context.getInput() }
		},
	})
	expect(await node.prepare(42)).toMatchObject({
		status: 'failure',
		error: { code: 'validation', boundary: 'input' },
	})
	expect(effects).toBe(0)
	const prepared = await node.prepare('input text')
	if (prepared.status !== 'success') throw new Error('Expected prepared input')
	expect(prepared.input).toBe('input text')
	expect(effects).toBe(0)
	const raw = await node.execute({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: pending,
	})
	expect(raw).toEqual({ status: 'success', value: 'input text' })
	expect(effects).toBe(1)
	expect(await node.settle(raw)).toEqual(raw)
	expect(await node.settle(raw)).toEqual(raw)
	expect(await node.settle({ status: 'success', value: 42 })).toMatchObject({
		status: 'failure',
		error: { code: 'validation', boundary: 'output' },
	})
	expect(effects).toBe(1)
})

it('infers supplied Schemas and exposes their exact instances through getter-only properties', () => {
	const input = s.object({ name: s.string(), score: s.number() })
	const output = s.object({ greeting: s.string(), score: s.number() })
	const error = s.object({ code: s.string() })
	const continuation = s.object({ cursor: s.number() })
	const node = Node.from({
		input,
		output,
		error,
		continuation,
		run: (context) => {
			expectTypeOf<typeof context>().toEqualTypeOf<
				ExecutionContext<{ name: string; score: number }, typeof continuation>
			>()
			expectTypeOf(context.getInput()).toEqualTypeOf<{ name: string; score: number }>()
			const turn = context.getTurn()
			if (turn.type === 'resume') expectTypeOf(turn.continuation).toEqualTypeOf<{ cursor: number }>()
			return { status: 'success', value: { greeting: context.getInput().name, score: context.getInput().score } }
		},
	})
	expect(node.input).toBe(input)
	expect(node.output).toBe(output)
	expect(node.error).toBe(error)
	expect(node.continuation).toBe(continuation)
	for (const property of ['input', 'output', 'error', 'continuation'])
		expect(Reflect.set(node, property, undefined)).toBe(false)
	expectTypeOf<Awaited<ReturnType<typeof node.prepare>>>().toEqualTypeOf<
		{ status: 'success'; input: SchemaValue<typeof input> } | { status: 'failure'; error: FailureDetails }
	>()
	expectTypeOf<ReturnType<typeof node.execute>>().toEqualTypeOf<
		Promise<RawNodeOutcome<typeof output, typeof error, typeof continuation>>
	>()
	expectTypeOf<ReturnType<typeof node.settle>>().toEqualTypeOf<
		Promise<SettledNodeOutcome<typeof output, typeof error, typeof continuation>>
	>()
	expectTypeOf<NodeOutcome<typeof output, typeof error, typeof continuation>>().toExtend<
		RawNodeOutcome<typeof output, typeof error, typeof continuation>
	>()
})

it('keeps the same Promise phase API for indeterminate Schema handles', async () => {
	const input: Schema<string> = s.string()
	const output: Schema<string> = s.string()
	const node = Node.from({ input, output, run: (context) => ({ status: 'success', value: context.getInput() }) })
	expectTypeOf<typeof node.input.async>().toEqualTypeOf<boolean>()
	const prepared = await node.prepare('value')
	if (prepared.status !== 'success') throw new Error('Expected prepared input')
	const raw = await node.execute({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: pending,
	})
	expect(await node.settle(raw)).toEqual({ status: 'success', value: 'value' })
})

it('snapshots definition fields and callbacks without freezing or replacing supplied Schemas', async () => {
	const original = s.string().metadata({ label: 'Original' })
	const replacement = s.string().metadata({ label: 'Replacement' })
	const definition = {
		output: original,
		run: (): { status: 'success'; value: string } => ({ status: 'success', value: 'before' }),
	}
	const node = Node.from(definition)
	definition.output = replacement
	definition.run = () => ({ status: 'success', value: 'after' })
	expect(node.output).toBe(original)
	expect(
		await node.execute({ getInput: () => undefined, getTurn: () => ({ type: 'start' }), getChildOutcome: pending }),
	).toEqual({ status: 'success', value: 'before' })
})

it('assigns precise Nodes to bare Node while keeping concrete calls and detached phases precise', async () => {
	const output = s.tuple([s.string(), s.number()])
	const specific = Node.from({
		input: s.object({ name: s.string() }),
		output,
		error: s.object({ code: s.string() }),
		continuation: s.object({ cursor: s.number() }),
		run: (context) => ({
			status: 'success',
			value: [context.getInput().name, 1] satisfies SchemaValue<typeof output>,
		}),
	})
	const node: Node = specific
	expect(node).toBe(specific)
	const prepare = specific.prepare
	const execute = specific.execute
	const settle = specific.settle
	const prepared = await prepare({ name: 'Ada' })
	if (prepared.status !== 'success') throw new Error('Expected prepared input')
	const raw = await execute({
		getInput: () => prepared.input,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: pending,
	})
	expect(await settle(raw)).toEqual({ status: 'success', value: ['Ada', 1] })
	const wrongContext = { getInput: () => 42, getTurn: () => ({ type: 'start' as const }), getChildOutcome: pending }
	// @ts-expect-error Concrete execution retains its declared input type.
	void execute(wrongContext)
})

it('adapts subclass child reads and keeps raw domain errors unknown until settlement', async () => {
	const output = s.string()
	const calls = vi.spyOn(output, 'validateAsync')
	const error = s.object({ code: s.string() })
	class Derived extends Node<undefined, typeof output, typeof error, undefined> {
		constructor() {
			super({
				output,
				error,
				run: async (context) => {
					expectTypeOf<typeof context>().toEqualTypeOf<ExecutionContext<undefined, undefined>>()
					expect(await context.getChildOutcome({ output, error }, 'child')).toEqual({
						ok: true,
						value: { status: 'success', value: 'child data' },
					})
					return { status: 'error', error: { code: 42 } }
				},
			})
		}
	}
	const derived = new Derived()
	const erased: Node = derived
	expect(erased).toBe(derived)
	const lookup = vi.fn(() =>
		Promise.resolve({ ok: true as const, value: { status: 'success' as const, value: 'child data' } }),
	)
	const raw = await derived.execute({
		getInput: () => undefined,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: lookup,
	})
	expect(lookup).toHaveBeenCalledExactlyOnceWith('child')
	expect(calls).toHaveBeenCalledExactlyOnceWith('child data')
	if (raw.status !== 'error') throw new Error('Expected raw error')
	expectTypeOf(raw.error).toEqualTypeOf<unknown>()
	expect(await derived.settle(raw)).toMatchObject({
		status: 'failure',
		error: { code: 'validation', boundary: 'error' },
	})
	const invalidAuthor = Node.from({
		output,
		error,
		// @ts-expect-error Public authors cannot widen declared error values to arbitrary raw data.
		run: () => ({ status: 'error', error: { code: 42 } }),
	})
	void invalidAuthor
	// @ts-expect-error Node construction is protected; public authors use from().
	expect(new Node({ run: () => ({ status: 'success' }) })).toBeInstanceOf(Node)
})

it('does not infer Schema declarations from incompatible authored return values', async () => {
	expectTypeOf<NodeDefinition<Schema<bigint>, undefined, undefined, undefined>['output']>().toEqualTypeOf<
		Schema<bigint>
	>()
	expectTypeOf<NodeDefinition<Schema<Date>, undefined, undefined, undefined>['output']>().toEqualTypeOf<
		Schema<Date>
	>()
	const output = s.string()
	const invalidOutput = Node.from({
		output,
		// @ts-expect-error The supplied string Schema is not widened by a numeric return.
		run: () => ({ status: 'success', value: 42 }),
	})
	expect(await invalidOutput.settle({ status: 'success', value: 42 })).toMatchObject({
		status: 'failure',
		error: { code: 'validation', boundary: 'output' },
	})
	const omitted = Node.from({
		// @ts-expect-error A value-returning callback cannot create an omitted output Schema.
		run: () => ({ status: 'success', value: 'unexpected' }),
	})
	expect(await omitted.settle({ status: 'success', value: 'unexpected' })).toMatchObject({
		status: 'failure',
		error: { code: 'validation', boundary: 'output' },
	})
	const invalidSchema = Node.from({
		// @ts-expect-error Declarations must be Schema instances, not payload values.
		output: 'text',
		run: () => ({ status: 'success' }),
	})
	expect(await invalidSchema.settle({ status: 'success', value: 'text' })).toEqual({
		status: 'failure',
		error: { code: 'execution', phase: 'settle' },
	})
})

it('keeps omitted declarations undefined and preserves zero versus one undefined preparation argument', async () => {
	const node = Node.from({ run: () => ({ status: 'success' }) })
	expectTypeOf<Extract<NodeOutcome<undefined, undefined, undefined>, { status: 'success' }>>().toEqualTypeOf<{
		status: 'success'
		value?: undefined
	}>()
	expectTypeOf<Extract<NodeOutcome<Schema<undefined>, undefined, undefined>, { status: 'success' }>>().toEqualTypeOf<{
		status: 'success'
		value: undefined
	}>()
	expectTypeOf<Extract<NodeOutcome<Schema<never>, undefined, undefined>, { status: 'success' }>>().toEqualTypeOf<{
		status: 'success'
		value: never
	}>()
	expectTypeOf<Parameters<Node<Schema<undefined>, undefined, undefined, undefined>['prepare']>>().toEqualTypeOf<
		[input: unknown]
	>()
	expect(node.input).toBeUndefined()
	expect(node.output).toBeUndefined()
	expect(node.error).toBeUndefined()
	expect(node.continuation).toBeUndefined()
	const missing = await node.prepare()
	const supplied = await node.prepare(undefined)
	expect(missing).toEqual({ status: 'success' })
	expect(Object.hasOwn(missing, 'input')).toBe(false)
	expect(supplied).toEqual({ status: 'success', input: undefined })
	expect(Object.hasOwn(supplied, 'input')).toBe(true)
	for (const value of [null, 0, false, '', {}, []]) {
		const rejected: unknown = await Reflect.apply(node.prepare, undefined, [value])
		expect(rejected).toMatchObject({ status: 'failure', error: { code: 'validation', boundary: 'input' } })
	}
	const extra: unknown = await Reflect.apply(node.prepare, undefined, [undefined, undefined])
	expect(extra).toMatchObject({ status: 'failure', error: { code: 'validation', boundary: 'input' } })
})

it('requires a supplied input argument before validating its value', async () => {
	const input = s.string()
	const calls = vi.spyOn(input, 'validateAsync')
	const node = Node.from({ input, run: () => ({ status: 'success' }) })
	// @ts-expect-error A declared input Schema requires an input argument.
	expect(await node.prepare()).toMatchObject({
		status: 'failure',
		error: { code: 'validation', errors: [{ messages: ['Missing input payload'] }] },
	})
	expect(calls).not.toHaveBeenCalled()
	expect(await node.prepare(undefined)).toMatchObject({ status: 'failure', error: { code: 'validation' } })
	expect(calls).toHaveBeenCalledOnce()
	expect(await node.prepare('Ada')).toEqual({ status: 'success', input: 'Ada' })
})

it.each(['output', 'error', 'continuation'] as const)(
	'preserves omitted and own-undefined %s payloads without Schema validation',
	async (boundary) => {
		const node = Node.from({ run: () => ({ status: 'success' }) })
		const missing =
			boundary === 'output'
				? { status: 'success' }
				: boundary === 'error'
					? { status: 'error' }
					: { status: 'pause', pause: { type: 'wait' } }
		const field = boundary === 'output' ? 'value' : boundary
		const supplied = { ...missing, [field]: undefined }
		expect(await node.settle(missing)).toBe(missing)
		expect(await node.settle(supplied)).toBe(supplied)
		expect(Object.hasOwn(await node.settle(missing), field)).toBe(false)
		expect(Object.hasOwn(await node.settle(supplied), field)).toBe(true)
		for (const value of [null, false, 0, '', {}])
			expect(await node.settle({ ...missing, [field]: value })).toMatchObject({
				status: 'failure',
				error: { code: 'validation', boundary },
			})
	},
)

it.each(['input', 'output', 'error', 'continuation'] as const)(
	'uses only validateAsync for the supplied %s Schema',
	async (boundary) => {
		const schema = s.string()
		vi.spyOn(schema, 'validate').mockImplementation(() => {
			throw new Error('Synchronous validation must not be called')
		})
		const calls = vi.spyOn(schema, 'validateAsync')
		let result: unknown
		switch (boundary) {
			case 'input':
				result = await Node.from({ input: schema, run: () => ({ status: 'success' }) }).prepare('value')
				break
			case 'output':
				result = await Node.from({ output: schema, run: () => ({ status: 'success', value: 'value' }) }).settle(
					{ status: 'success', value: 'value' },
				)
				break
			case 'error':
				result = await Node.from({ error: schema, run: () => ({ status: 'success' }) }).settle({
					status: 'error',
					error: 'value',
				})
				break
			case 'continuation':
				result = await Node.from({ continuation: schema, run: () => ({ status: 'success' }) }).settle({
					status: 'pause',
					continuation: 'value',
					pause: { type: 'wait' },
				})
				break
			default:
				throw new Error('Unexpected value boundary')
		}
		expect(calls).toHaveBeenCalledExactlyOnceWith('value')
		expect(result).not.toMatchObject({ status: 'failure' })
	},
)

it.each(['output', 'error', 'continuation'] as const)(
	'requires the declared %s field before ordinary value validation',
	async (boundary) => {
		const schema = s.string()
		const calls = vi.spyOn(schema, 'validateAsync')
		let result: unknown
		switch (boundary) {
			case 'output':
				result = await Node.from({
					output: schema,
					run: () => ({ status: 'success', value: 'unused' }),
				}).settle({ status: 'success' })
				break
			case 'error':
				result = await Node.from({ error: schema, run: () => ({ status: 'success' }) }).settle({
					status: 'error',
				})
				break
			case 'continuation':
				result = await Node.from({ continuation: schema, run: () => ({ status: 'success' }) }).settle({
					status: 'pause',
					pause: { type: 'wait' },
				})
				break
			default:
				throw new Error('Unexpected value boundary')
		}
		expect(result).toMatchObject({ status: 'failure', error: { code: 'validation', boundary } })
		expect(calls).not.toHaveBeenCalled()
	},
)

it('forwards the exact native validation output at each Node value boundary', async () => {
	const schema = s.object({ name: s.string(), nested: s.object({ score: s.number() }) })
	const calls = vi.spyOn(schema, 'validateAsync')
	const node = Node.from({
		input: schema,
		output: schema,
		error: schema,
		continuation: schema,
		run: (context) => ({ status: 'success', value: context.getInput() }),
	})
	const value = { name: 'Ada', nested: { score: 7 } }
	const nativeValue = async (index: number) => {
		const call = calls.mock.results[index]
		if (call?.type !== 'return') throw new Error('Expected a validation return')
		const native = await call.value
		if (!native.valid) throw new Error('Expected native validation success')
		return native.value
	}
	const prepared = await node.prepare(value)
	if (prepared.status !== 'success') throw new Error('Expected prepared input')
	expect(prepared.input).toBe(await nativeValue(0))
	const success = await node.settle({ status: 'success', value })
	if (success.status !== 'success') throw new Error('Expected success')
	expect(success.value).toBe(await nativeValue(1))
	const failed = await node.settle({ status: 'error', error: value })
	if (failed.status !== 'error') throw new Error('Expected domain error')
	expect(failed.error).toBe(await nativeValue(2))
	const paused = await node.settle({ status: 'pause', continuation: value, pause: { type: 'wait' } })
	if (paused.status !== 'pause') throw new Error('Expected pause')
	expect(paused.continuation).toBe(await nativeValue(3))
	expect(calls).toHaveBeenCalledTimes(4)
})

it('retains the exact native error array and adds the appropriate Node boundary', async () => {
	const schema = s.object({ items: s.list(s.object({ value: s.string().min(3) })), 'literal.key': s.string().min(3) })
	const calls = vi.spyOn(schema, 'validateAsync')
	const node = Node.from({
		input: schema,
		output: schema,
		error: schema,
		continuation: schema,
		run: (context) => ({ status: 'success', value: context.getInput() }),
	})
	const value = { items: [{ value: 'a' }], 'literal.key': 'b' }
	const operations = [
		['input', () => node.prepare(value)],
		['output', () => node.settle({ status: 'success', value })],
		['error', () => node.settle({ status: 'error', error: value })],
		['continuation', () => node.settle({ status: 'pause', continuation: value, pause: { type: 'wait' } })],
	] as const
	for (const [boundary, operation] of operations) {
		const result = await operation()
		if (result.status !== 'failure' || result.error.code !== 'validation')
			throw new Error('Expected Node validation failure')
		const call = calls.mock.results.at(-1)
		if (call?.type !== 'return') throw new Error('Expected a validation return')
		const native = await call.value
		if (native.valid) throw new Error('Expected native validation failure')
		expect(result.error.boundary).toBe(boundary)
		expect(result.error.errors).toBe(native.error.errors)
	}
})

it('contains genuine Schema getter exceptions at prepare and settle boundaries', async () => {
	const schema = s.object({ value: s.string() })
	const node = Node.from({
		input: schema,
		output: schema,
		error: schema,
		continuation: schema,
		run: () => ({ status: 'failure', error: { code: 'execution', phase: 'execute' } }),
	})
	const failure: unknown = Symbol('private validator failure')
	const value = {
		get value() {
			throw failure
		},
	}
	expect(await node.prepare(value)).toEqual({ status: 'failure', error: { code: 'execution', phase: 'prepare' } })
	for (const outcome of [
		{ status: 'success', value },
		{ status: 'error', error: value },
		{ status: 'pause', continuation: value, pause: { type: 'wait' } },
	])
		expect(await node.settle(outcome)).toEqual({ status: 'failure', error: { code: 'execution', phase: 'settle' } })
})

it('validates continuation once before inspecting child requests', async () => {
	const continuation = s.string().min(3, 'Invalid continuation')
	const calls = vi.spyOn(continuation, 'validateAsync')
	const node = Node.from({ continuation, run: () => ({ status: 'success' }) })
	const result = await node.settle({
		status: 'pause',
		continuation: 'x',
		pause: {
			type: 'call',
			get children() {
				throw new Error('Children must not be inspected')
			},
		},
	})
	expect(result).toMatchObject({
		status: 'failure',
		error: {
			code: 'validation',
			boundary: 'continuation',
		},
	})
	expect(calls).toHaveBeenCalledOnce()
})

it('passes pending and actual child failures through the Node-owned adapter without value validation', async () => {
	const output = s.string()
	const calls = vi.spyOn(output, 'validateAsync')
	const contract = { output, error: undefined }
	const actual = { status: 'failure', error: { code: 'execution', phase: 'settle' } } as const
	const waiting = { status: 'pending' } as const
	const node = Node.from({
		run: async (context) => {
			const result = await context.getChildOutcome(contract, 'child')
			expect(result).toEqual({ ok: true, value: actual })
			if (result.ok) expect(result.value).toBe(actual)
			const pendingResult = await context.getChildOutcome(contract, 'pending')
			expect(pendingResult).toEqual({ ok: true, value: waiting })
			if (pendingResult.ok) expect(pendingResult.value).toBe(waiting)
			return { status: 'success' }
		},
	})
	const lookup = vi.fn((key: string) =>
		Promise.resolve({ ok: true as const, value: key === 'child' ? actual : waiting }),
	)
	expect(
		await node.execute({ getInput: () => undefined, getTurn: () => ({ type: 'start' }), getChildOutcome: lookup }),
	).toEqual({ status: 'success' })
	expect(calls).not.toHaveBeenCalled()
	expect(lookup).toHaveBeenCalledTimes(2)
	expect(lookup).toHaveBeenNthCalledWith(1, 'child')
	expect(lookup).toHaveBeenNthCalledWith(2, 'pending')
})

it('retains host operation errors as operation results rather than manufacturing child failures', async () => {
	const hostError = { ok: false, error: { type: 'claim-lost' } } as const
	const node = Node.from({
		run: async (context) => {
			expect(await context.getChildOutcome({ output: undefined, error: undefined }, 'child')).toBe(hostError)
			return { status: 'success' }
		},
	})
	expect(
		await node.execute({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve(hostError),
		}),
	).toEqual({ status: 'success' })
})

it('performs fresh serial/concurrent receiving reads and preserves the canonical payload', async () => {
	const output = s.object({ name: s.string(), nested: s.object({ score: s.number() }) })
	const calls = vi.spyOn(output, 'validateAsync')
	const canonical = { status: 'success', value: { name: 'Ada', nested: { score: 7 } } } as const
	const contract = { output, error: undefined }
	const lookup = vi.fn(() => Promise.resolve({ ok: true as const, value: canonical }))
	const node = Node.from({
		run: async (context) => {
			const first = await context.getChildOutcome(contract, 'child')
			const [second, third] = await Promise.all([
				context.getChildOutcome(contract, 'child'),
				context.getChildOutcome(contract, 'child'),
			])
			for (const [index, result] of [first, second, third].entries()) {
				if (!result.ok || result.value.status !== 'success') throw new Error('Expected receiving success')
				expectTypeOf(result.value.value).toEqualTypeOf<SchemaValue<typeof output>>()
				const call = calls.mock.results[index]
				if (call?.type !== 'return') throw new Error('Expected a validation return')
				const native = await call.value
				if (!native.valid) throw new Error('Expected native validation success')
				expect(result.value.value).toBe(native.value)
			}
			expect(first).not.toBe(second)
			expect(second).not.toBe(third)
			return { status: 'success' }
		},
	})
	expect(
		await node.execute({ getInput: () => undefined, getTurn: () => ({ type: 'start' }), getChildOutcome: lookup }),
	).toEqual({ status: 'success' })
	expect(lookup).toHaveBeenCalledTimes(3)
	expect(calls).toHaveBeenCalledTimes(3)
	expect(canonical).toEqual({ status: 'success', value: { name: 'Ada', nested: { score: 7 } } })
})

it('distinguishes receiving validation errors, absent fields and omitted contract payloads', async () => {
	const contract = { output: s.string(), error: s.number() }
	const outcomes: ChildOutcome[] = [
		{ status: 'success' },
		{ status: 'success', value: 42 },
		{ status: 'error' },
		{ status: 'error', error: 'bad' },
	]
	const node = Node.from({
		run: async (context) => {
			for (let index = 0; index < outcomes.length; index += 1)
				expect(await context.getChildOutcome(contract, String(index))).toMatchObject({
					ok: false,
					error: { type: 'validation', boundary: index < 2 ? 'output' : 'error' },
				})
			const empty = { output: undefined, error: undefined }
			expect(await context.getChildOutcome(empty, 'empty')).toMatchObject({
				ok: true,
				value: { status: 'success' },
			})
			expect(await context.getChildOutcome(empty, '0')).toMatchObject({ ok: true, value: { status: 'success' } })
			expect(await context.getChildOutcome(empty, '1')).toMatchObject({
				ok: false,
				error: { type: 'validation', boundary: 'output' },
			})
			return { status: 'success' }
		},
	})
	const raw = await node.execute({
		getInput: () => undefined,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: (key) =>
			Promise.resolve({
				ok: true,
				value: key === 'empty' ? { status: 'success', value: undefined } : outcomes[Number(key)]!,
			}),
	})
	expect(raw).toEqual({ status: 'success' })
})

it('propagates exact receiving exceptions to authored run without retries', async () => {
	const output = s.object({ value: s.string() })
	const failure: unknown = Symbol('receiver exception')
	let reads = 0
	const canonical = {
		status: 'success',
		value: {
			get value() {
				reads += 1
				throw failure
			},
		},
	} as const
	const node = Node.from({
		run: async (context) => {
			let thrown: unknown
			try {
				await context.getChildOutcome({ output, error: undefined }, 'child')
			} catch (error) {
				thrown = error
			}
			expect(thrown).toBe(failure)
			return { status: 'success' }
		},
	})
	expect(
		await node.execute({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true, value: canonical }),
		}),
	).toEqual({ status: 'success' })
	expect(reads).toBe(1)
})

it('rejects malformed authored outcomes and contains uncaught run exceptions', async () => {
	const context: HostExecutionContext<undefined, undefined> = {
		getInput: () => undefined,
		getTurn: () => ({ type: 'start' }),
		getChildOutcome: pending,
	}
	for (const run of [
		() => null,
		() => ({ status: 'future' }),
		() => {
			throw new Error('private run detail')
		},
	]) {
		const definition = { run: () => ({ status: 'success' as const }) }
		Reflect.set(definition, 'run', run)
		expect(await Node.from(definition).execute(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'execute' },
		})
	}
})
