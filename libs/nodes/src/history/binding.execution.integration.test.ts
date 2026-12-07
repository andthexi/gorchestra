import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import {
	Binding,
	InvocationHistory,
	Node,
	Registry,
	type DeepReadonly,
	type HistoryContext,
	type JSONValue,
	type PreparationOutcome,
	type InvocationRecord,
} from '@gorchestra/nodes'

import { nodeDefinition } from '../node'

class Computed<Value, Accumulator = unknown> extends Binding<Value, Accumulator> {
	constructor(readonly compute: (accumulator: DeepReadonly<Accumulator>) => Value) {
		super()
	}
	override getValue(accumulator: DeepReadonly<Accumulator>): Value {
		return this.compute(accumulator)
	}
}

function checkpoint<T>(outcome: T) {
	return { at: 'binding checkpoint', outcome }
}

function host(node: unknown, loads: string[]): HistoryContext {
	return {
		registry: new Registry({
			backends: [
				{
					load: (request) => {
						loads.push(request.module)
						return { status: 'success', version: 'v1', exports: { Pipeline: node } }
					},
				},
			],
		}),
		getChildResult: () => Promise.resolve({ status: 'none' }),
	}
}

async function drive(node: unknown, input: { value: unknown } | undefined = undefined) {
	const loads: string[] = []
	const records: Record<string, unknown>[] = [
		{
			id: 'I1',
			run: ['E1'],
			scope: [],
			stage: {
				type: 'initial',
				node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
				...(input === undefined ? {} : { input: input.value }),
			},
			turn: { type: 'start' },
		},
	]
	let current = 'I1'
	for (;;) {
		const record = records.find((r) => r['id'] === current)!
		let history = await InvocationHistory.compile(host(node, loads), JSON.stringify(records), current)
		const prepared = history.prepare()
		if (prepared === null) expect(record['turn']).toMatchObject({ type: 'resume' })
		else record['prepared'] = checkpoint(prepared)
		history = await InvocationHistory.compile(host(node, loads), JSON.stringify(records), current)
		expect(history.prepare()).toBeNull()
		const returned = await history.run()
		if (returned !== null) record['returned'] = checkpoint(returned)
		history = await history.recompile(JSON.stringify(records))
		expect(await history.run()).toBeNull()
		const processed = history.process()
		expect(processed).not.toBeNull()
		record['processed'] = checkpoint(processed)
		history = await InvocationHistory.compile(host(node, loads), JSON.stringify(records), current)
		expect(history.prepare()).toBeNull()
		expect(await history.run()).toBeNull()
		expect(history.process()).toBeNull()
		const loadCount = loads.length
		const next = history.next()
		expect(history.next()).toEqual(next)
		expect(loads).toHaveLength(loadCount)
		if (next.length === 0) return { records, processed, loads }
		expect(next).toHaveLength(1)
		const instruction = next[0]!
		current = `I${records.length + 1}`
		records.push({
			id: current,
			run: instruction.run,
			scope: instruction.scope,
			stage: instruction.stage,
			turn: instruction.turn,
		})
	}
}

it('evaluates custom input and final Bindings through exact code references without saved-phase replay', async () => {
	let factories = 0
	let inputs = 0
	let finals = 0
	const calls: unknown[] = []
	const child = Node.from({
		input: v.object({ document: v.string() }),
		output: v.boolean(),
		run: (_context, invocation) => {
			calls.push(invocation.input)
			return { status: 'success', value: invocation.input.document === 'Draft' }
		},
	})
	const input = new Computed<{ document: string }, { input: { document: string } }>((a) => {
		inputs += 1
		return a.input
	})
	const final = new Computed<boolean, { steps: { review: { output: boolean } } }>((a) => {
		finals += 1
		return a.steps.review.output
	})
	const pipeline = Node.sequence({
		input: v.object({ document: v.string() }),
		output: v.boolean(),
		returns: (b) => {
			factories += 1
			return b.literal(false)
		},
	})
		.step('review', child, () => {
			factories += 1
			return input
		})
		.returns(v.boolean(), () => {
			factories += 1
			return final
		})
	const inputSpy = vi.spyOn(nodeDefinition(child).input, 'validate')
	const outputSpy = vi.spyOn(nodeDefinition(child).output, 'validate')
	try {
		const result = await drive(pipeline, { value: { document: 'Draft' } })
		expect(result.processed).toEqual({ status: 'success', value: true })
		expect(calls).toEqual([{ document: 'Draft' }])
		expect(inputs).toBe(1)
		expect(finals).toBe(1)
		expect(factories).toBe(3)
		expect(inputSpy).toHaveBeenCalledTimes(1)
		expect(outputSpy).toHaveBeenCalledTimes(1)
		expect(result.records[0]?.['stage']).toEqual({
			type: 'initial',
			node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
			input: { document: 'Draft' },
		})
	} finally {
		vi.restoreAllMocks()
	}
})

it('projects no-input summaries and inherited return visibility without hiding later work', async () => {
	const snapshots: unknown[] = []
	const calls: string[] = []
	const child = Node.from({
		output: v.string(),
		run: () => {
			calls.push('work')
			return { status: 'success', value: 'Done' }
		},
	})
	const cleanup = Node.from({
		input: v.string(),
		output: v.boolean(),
		run: () => {
			calls.push('cleanup')
			return { status: 'success', value: true }
		},
	})
	const retained = new Computed<string>((a) => {
		snapshots.push(a)
		return 'final'
	})
	const input = new Computed<string>((a) => {
		snapshots.push(a)
		return 'clean'
	})
	const base = Node.sequence({ output: v.string(), returns: (b) => b.literal('initial') })
		.step('__proto__', child)
		.returns(v.string(), () => retained)
	const pipeline = base.step('cleanup', cleanup, () => input)
	const result = await drive(pipeline)
	expect(result.processed).toEqual({ status: 'success', value: 'final' })
	expect(calls).toEqual(['work', 'cleanup'])
	expect(snapshots).toEqual([
		{ steps: { ['__proto__']: { output: 'Done' } } },
		{ steps: { ['__proto__']: { output: 'Done' } } },
	])
	for (const snapshot of snapshots) {
		expect(snapshot).not.toHaveProperty('input')
		expect(Object.hasOwn((snapshot as { steps: object }).steps, '__proto__')).toBe(true)
	}
	snapshots.length = 0
	await drive(pipeline.returns(v.string(), () => retained))
	expect(snapshots.at(-1)).toEqual({
		steps: { ['__proto__']: { output: 'Done' }, cleanup: { input: 'clean', output: true } },
	})
})

it('saves compact binding failures for invalid input and final values without validator or child execution', async () => {
	let thenCalls = 0
	const invalid: readonly (() => unknown)[] = [
		() => {
			throw new Error('private document secret')
		},
		() => undefined,
		() => Promise.resolve('secret'),
		() => ({
			then: () => {
				thenCalls += 1
				return 'secret'
			},
		}),
		() => () => 'secret',
	]
	const failure: PreparationOutcome<string> = {
		status: 'failure',
		error: { code: 'binding', message: 'Binding evaluation failed' },
	}
	for (const compute of invalid) {
		let evaluations = 0
		let runs = 0
		const custom = new Computed<unknown>(() => {
			evaluations += 1
			return compute()
		}) as Binding<string>
		const child = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				runs += 1
				return { status: 'success', value: '' }
			},
		})
		const base = Node.sequence({ output: v.string(), returns: (b) => b.literal('initial') })
		const inputSpy = vi.spyOn(nodeDefinition(child).input, 'validate')
		try {
			const inputResult = await drive(base.step('work', child, () => custom))
			expect(inputResult.processed).toEqual(failure)
			expect(inputResult.records.at(-1)?.['prepared']).toEqual(checkpoint(failure))
			expect(inputResult.records.at(-1)).not.toHaveProperty('returned')
			expect(JSON.stringify(inputResult.records)).not.toContain('secret')
			expect(inputSpy).not.toHaveBeenCalled()
			expect(runs).toBe(0)
			expect(evaluations).toBe(1)
		} finally {
			vi.restoreAllMocks()
		}
		const final = base.returns(v.string(), () => custom)
		const outputSpy = vi.spyOn(nodeDefinition(final).publicOutput, 'validate')
		try {
			const finalResult = await drive(final)
			expect(finalResult.processed).toEqual(failure)
			expect(finalResult.records.at(-1)?.['returned']).toEqual(checkpoint(failure))
			expect(outputSpy).not.toHaveBeenCalled()
			expect(evaluations).toBe(2)
		} finally {
			vi.restoreAllMocks()
		}
	}
	const declared = Node.from({ input: v.string(), output: v.string(), run: () => ({ status: 'success', value: '' }) })
	expect(declared).toBeInstanceOf(Node)
	const typed: InvocationRecord<typeof declared> = {
		id: 'I1',
		run: ['E1'],
		scope: [],
		stage: {
			type: 'initial',
			node: { type: 'reference', module: 'pipelines', export: 'Pipeline', version: 'v1' },
			input: '',
		},
		turn: { type: 'start' },
		prepared: checkpoint(failure),
		processed: checkpoint(failure),
	}
	expect(typed.prepared.outcome.error.code).toBe('binding')
	expect(thenCalls).toBe(0)
	const invalidCheckpoint = {
		...typed,
		prepared: checkpoint({ status: 'failure', error: { code: 'binding', message: 'leaked data' } }),
	}
	await expect(
		InvocationHistory.compile(host(declared, []), JSON.stringify([invalidCheckpoint]), 'I1'),
	).rejects.toThrow('Invalid invocation history')
	const rejectedTypes = () => {
		const leaked: PreparationOutcome<string> = {
			status: 'failure',
			// @ts-expect-error safe binding preparation message is fixed
			error: { code: 'binding', message: 'private data' },
		}
		const wrong: PreparationOutcome<string> = {
			status: 'failure',
			// @ts-expect-error binding failures do not carry validation boundaries
			error: { code: 'binding', message: 'Binding evaluation failed', boundary: 'input' },
		}
		void leaked
		void wrong
	}
	void rejectedTypes
})

it('rejects unsupported whole object kinds at custom input, final and composite member boundaries', async () => {
	class Unsupported {
		title = 'secret'
	}
	const values = [
		new Map([['x', 1]]),
		new Date('2020-01-01'),
		/x/,
		new Set([1]),
		new Uint8Array([1]),
		new Error('secret'),
		new Unsupported(),
	]
	const contract = v.define<JSONValue, JSONValue>(() => null, { schema: () => ({}) })
	const failure = { status: 'failure', error: { code: 'binding', message: 'Binding evaluation failed' } }
	for (const value of values) {
		let evaluations = 0
		const custom = new Computed<unknown>(() => {
			evaluations += 1
			return value
		}) as Binding<JSONValue>
		const run = vi.fn(() => ({ status: 'success' as const, value: null }))
		const child = Node.from({ input: contract, output: v.null(), run })
		const base = Node.sequence({ output: contract, returns: (b) => b.literal(null) })
		for (const member of [false, true]) {
			const input = base.step('work', child, (b) => (member ? b.object({ invalid: custom }) : custom))
			const inputSpy = vi.spyOn(nodeDefinition(child).input, 'validate')
			try {
				const result = await drive(input)
				expect(result.processed).toEqual(failure)
				expect(result.records.at(-1)?.['prepared']).toEqual(checkpoint(failure))
				expect(result.records.at(-1)).not.toHaveProperty('returned')
				expect(inputSpy).not.toHaveBeenCalled()
				expect(run).not.toHaveBeenCalled()
			} finally {
				vi.restoreAllMocks()
			}
			const final = base.returns(contract, (b) => (member ? b.array([custom]) : custom))
			const outputSpy = vi.spyOn(nodeDefinition(final).publicOutput, 'validate')
			try {
				const result = await drive(final)
				expect(result.processed).toEqual(failure)
				expect(result.records.at(-1)?.['returned']).toEqual(checkpoint(failure))
				expect(outputSpy).not.toHaveBeenCalled()
			} finally {
				vi.restoreAllMocks()
			}
		}
		expect(evaluations).toBe(4)
	}
})

it('preserves supported whole values and established nested serialization failure ownership', async () => {
	const contract = v.define<JSONValue, JSONValue>(() => null, { schema: () => ({}) })
	const plain = Object.assign(Object.create(null) as Record<string, JSONValue>, { title: 'Draft' })
	for (const value of [null, false, 7, 'Draft', { title: 'Draft' }, plain, ['Draft', 7]] as const) {
		const pipeline = Node.sequence({ output: contract, returns: () => new Computed<JSONValue>(() => value) })
		expect((await drive(pipeline)).processed).toEqual({ status: 'success', value })
	}
	const cyclic: Record<string, unknown> = {}
	cyclic['self'] = cyclic
	for (const value of [{ nested: () => true }, cyclic]) {
		const custom = new Computed<unknown>(() => value) as Binding<JSONValue>
		const pipeline = Node.sequence({ output: contract, returns: () => custom })
		expect((await drive(pipeline)).processed).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node run failed' },
		})
	}
})

it('keeps successfully returned invalid JSON at validation and retains existing input/output size failures', async () => {
	const child = Node.from({ input: v.string(), output: v.boolean(), run: () => ({ status: 'success', value: true }) })
	const base = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(true) })
	const bad = new Computed<JSONValue>(() => 1) as Binding<string>
	expect((await drive(base.step('work', child, () => bad))).processed).toEqual({
		status: 'failure',
		error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
	})
	expect((await drive(base.returns(v.string(), () => bad))).processed).toEqual({
		status: 'failure',
		error: { code: 'validation', boundary: 'output', message: 'Node validation failed' },
	})
	const large = new Computed<string>(() => 'x'.repeat(1_048_577))
	expect((await drive(base.step('work', child, () => large))).processed).toEqual({
		status: 'failure',
		error: { code: 'execution', message: 'Node preparation failed' },
	})
	expect((await drive(base.returns(v.string(), () => large))).processed).toEqual({
		status: 'failure',
		error: { code: 'execution', message: 'Node payload exceeds limit' },
	})
	expect((await drive(base.returns(v.null(), () => new Computed<null>(() => null)))).processed).toEqual({
		status: 'success',
		value: null,
	})
})

it('detaches mutable custom snapshots and retained returned objects before receiving defaults', async () => {
	const snapshots: unknown[] = []
	const source = { title: 'Producer' }
	const retained: { title: string; role?: string } = { title: 'Retained' }
	const defaulted = v.define<{ title: string; role?: string }, { title: string; role?: string }>(
		() => ({ title: '' }),
		{
			schema: () => ({
				type: 'object',
				properties: { title: { type: 'string' }, role: { type: 'string', default: 'reviewer' } },
				required: ['title'],
				additionalProperties: false,
			}),
		},
	)
	const producer = Node.from({
		output: v.object({ title: v.string() }),
		run: () => ({ status: 'success', value: source }),
	})
	const receiver = Node.from({
		input: defaulted,
		output: v.boolean(),
		run: (_ctx, invocation) => {
			snapshots.push(invocation.input)
			return { status: 'success', value: true }
		},
	})
	const mutate = new Computed<{ title: string }, { steps: { producer: { output: { title: string } } } }>((a) => {
		const untyped = a as { steps: { producer: { output: { title: string } } } }
		untyped.steps.producer.output.title = 'Mutated snapshot'
		return untyped.steps.producer.output
	})
	const final = new Computed<
		{ title: string; role?: string },
		{
			steps: {
				producer: { output: { title: string } }
				receiver: { input: { title: string; role?: string }; output: boolean }
			}
		}
	>((a) => {
		snapshots.push(a)
		return retained
	})
	const pipeline = Node.sequence({ output: v.boolean(), returns: (b) => b.literal(false) })
		.step('producer', producer)
		.step('receiver', receiver, () => mutate)
		.returns(defaulted, () => final)
	const result = await drive(pipeline)
	expect(result.processed).toEqual({ status: 'success', value: { title: 'Retained', role: 'reviewer' } })
	expect(source).toEqual({ title: 'Producer' })
	expect(retained).toEqual({ title: 'Retained' })
	expect(snapshots).toEqual([
		{ title: 'Mutated snapshot', role: 'reviewer' },
		{
			steps: {
				producer: { output: { title: 'Producer' } },
				receiver: { input: { title: 'Mutated snapshot', role: 'reviewer' }, output: true },
			},
		},
	])
	expect(result.records[1]?.['processed']).toEqual(checkpoint({ status: 'success', value: { title: 'Producer' } }))
	expect(result.records.at(-1)?.['returned']).toEqual(checkpoint({ status: 'success', value: { title: 'Retained' } }))
	await drive(pipeline)
	expect(retained).toEqual({ title: 'Retained' })
})

it('evaluates nested entry in caller scope and final Bindings in their own scope with only public child summaries', async () => {
	const snapshots: unknown[] = []
	const leaf = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'Leaf' }) })
	const nestedReturn = new Computed<string, { input: string; steps: { local: { output: string } } }>((a) => {
		snapshots.push({ where: 'nested-final', value: a })
		return `${a.input}:${a.steps.local.output}`
	})
	const nested = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('initial') })
		.step('local', leaf)
		.returns(v.string(), () => nestedReturn)
	const entry = new Computed<string, { input: string; steps: { before: { output: string } } }>((a) => {
		snapshots.push({ where: 'entry', value: a })
		return `${a.input}:${a.steps.before.output}`
	})
	const outerReturn = new Computed<
		string,
		{ input: string; steps: { before: { output: string }; nested: { input: string; output: string } } }
	>((a) => {
		snapshots.push({ where: 'outer-final', value: a })
		return a.steps.nested.output
	})
	const pipeline = Node.sequence({ input: v.string(), output: v.string(), returns: (b) => b.literal('initial') })
		.step('before', leaf)
		.step('nested', nested, () => entry)
		.returns(v.string(), () => outerReturn)
	const result = await drive(pipeline, { value: 'Root' })
	expect(result.processed).toEqual({ status: 'success', value: 'Root:Leaf:Leaf' })
	expect(snapshots).toEqual([
		{ where: 'entry', value: { input: 'Root', steps: { before: { output: 'Leaf' } } } },
		{ where: 'nested-final', value: { input: 'Root:Leaf', steps: { local: { output: 'Leaf' } } } },
		{
			where: 'outer-final',
			value: {
				input: 'Root',
				steps: { before: { output: 'Leaf' }, nested: { input: 'Root:Leaf', output: 'Root:Leaf:Leaf' } },
			},
		},
	])
	const absentSnapshots: unknown[] = []
	const absentNested = Node.sequence({
		output: v.string(),
		returns: () =>
			new Computed<string>((a) => {
				absentSnapshots.push(a)
				return 'No input'
			}),
	}).step('local', leaf)
	const absentOuter = Node.sequence({ output: v.string(), returns: (b) => b.literal('initial') })
		.step('nested', absentNested)
		.returns(
			v.string(),
			() =>
				new Computed<string>((a) => {
					absentSnapshots.push(a)
					return 'Done'
				}),
		)
	await drive(absentOuter)
	expect(absentSnapshots).toEqual([{ steps: {} }, { steps: { nested: { output: 'No input' } } }])
})

it('resumes authored waits from saved prepared input without reevaluating custom Bindings or producer validators', async () => {
	let evaluations = 0
	let runs = 0
	const input = new Computed<string>(() => {
		evaluations += 1
		return 'Prepared'
	})
	const child = Node.from({
		input: v.string(),
		output: v.string(),
		continuation: v.null(),
		run: (_ctx, invocation) => {
			runs += 1
			expect(invocation.input).toBe('Prepared')
			return invocation.type === 'start'
				? { status: 'wait', duration: 1, continuation: null }
				: { status: 'success', value: 'Resumed' }
		},
	})
	const pipeline = Node.sequence({ output: v.string(), returns: (b) => b.literal('initial') })
		.step('work', child, () => input)
		.returns(
			v.string(),
			() => new Computed<string, { steps: { work: { output: string } } }>((a) => a.steps.work.output),
		)
	const spy = vi.spyOn(nodeDefinition(child).input, 'validate')
	try {
		const result = await drive(pipeline)
		expect(result.processed).toEqual({ status: 'success', value: 'Resumed' })
		expect(evaluations).toBe(1)
		expect(runs).toBe(2)
		expect(spy).toHaveBeenCalledTimes(1)
		expect(result.records[2]?.['turn']).toEqual({ type: 'resume', from: 'I2' })
		expect(result.records[2]).not.toHaveProperty('prepared')
	} finally {
		vi.restoreAllMocks()
	}
})
