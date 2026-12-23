import { Node, NodeResolver, Source } from '@gorchestra/nodes'
import type { LoadResult } from '@gorchestra/nodes'
import { v } from 'valleyed'
import { expect, it, vi } from 'vitest'

import { createEngineTestHarness } from '../testing/engine-harness.js'
import { InMemoryStore } from '../testing/in-memory-store/index.js'
import { Engine } from './index.js'

class PackageSource extends Source {
	constructor(readonly nodes: Record<string, Extract<LoadResult, { status: 'success' }>['node']>) {
		super()
	}

	listPackages() {
		return Promise.resolve({
			status: 'success' as const,
			value: [{ id: 'pkg', description: '', defaultVersion: 'v1' }],
		})
	}

	getPackage() {
		return Promise.resolve({
			status: 'success' as const,
			value: { id: 'pkg', description: '', defaultVersion: 'v1' },
		})
	}

	listVersions() {
		return Promise.resolve({ status: 'success' as const, value: [{ version: 'v1', description: '' }] })
	}

	getVersion() {
		return Promise.resolve({ status: 'success' as const, value: { version: 'v1', description: '' } })
	}

	listNodes() {
		return Promise.resolve({
			status: 'success' as const,
			value: Object.keys(this.nodes).map((name) => ({ name, description: '' })),
		})
	}

	getNode(_packageId: string, _version: string, name: string) {
		const node = this.nodes[name]
		return Promise.resolve(
			node
				? { status: 'success' as const, value: node }
				: { status: 'not-found' as const, target: 'node' as const },
		)
	}
}

class LocalEngine extends Engine {
	#testResolver: NodeResolver
	get testResolver() {
		return this.#testResolver
	}
	#harness: ReturnType<typeof createEngineTestHarness>
	constructor(configuration: ConstructorParameters<typeof Engine>[0]) {
		super(configuration)
		this.#testResolver = configuration.resolver
		this.#harness = createEngineTestHarness(
			configuration.store,
			configuration.resolver,
			configuration.heartbeat,
			() => Promise.resolve(),
			() => Promise.resolve(() => {}),
		)
	}
	protected publish = async () => {}
	protected subscribe = (onWork: () => void) => this.#harness.subscribe(onWork)
	override consume = async (): Promise<void> => this.#harness.consume().run()
	stopTestConsumers = () => this.#harness.stopConsumers()
	testHarness = () => this.#harness
}

function fixture(
	nodes: Record<string, Extract<LoadResult, { status: 'success' }>['node']>,
	store = new InMemoryStore(),
) {
	const engine = new LocalEngine({
		store,
		resolver: new NodeResolver({ sources: { catalog: new PackageSource(nodes) } }),
		heartbeat: { intervalMs: 30_000, timeoutMs: 60_000 },
	})
	return { engine, store, resolver: engine.testResolver, harness: engine.testHarness() }
}

const reference = { source: 'catalog', package: 'pkg', node: 'entry' }

function runtimeHarness(engine: Engine, _store: InMemoryStore) {
	return (engine as LocalEngine).testHarness()
}

function runtime(engine: Engine, _store: InMemoryStore, _resolver: NodeResolver) {
	return runtimeHarness(engine, _store)
}

async function attempt(engine: Engine, store: InMemoryStore, _resolver: NodeResolver) {
	const internal = runtimeHarness(engine, store)
	return internal.enterClaimedWork((claim) => internal.runInitialRoot(claim))
}

function deferred<Value = void>() {
	let resolve!: (value: Value) => void
	const promise = new Promise<Value>((complete) => {
		resolve = complete
	})
	return { promise, resolve }
}

async function consumeRound(engine: Engine, store: InMemoryStore, id: string, order: number) {
	const consumer = runtimeHarness(engine, store).consume().run()
	const completed = consumer.then(() => {
		throw new Error('Consumer completed before Round settlement')
	})
	try {
		await Promise.race([
			vi.waitFor(async () => expect((await store.getCallWithRounds(id))?.rounds[order]?.settled).toBeDefined()),
			completed,
		])
		return await store.getCallWithRounds(id)
	} finally {
		;(engine as LocalEngine).stopTestConsumers()
		await consumer
	}
}

it('settles untimed wait and resumes exactly once with processed continuation and prepared input', async () => {
	const effects: unknown[] = []
	let preparations = 0
	let continuations = 0
	const node = Node.from({
		input: v.string().pipe((value) => {
			preparations += 1
			return value.toUpperCase()
		}),
		output: v.string(),
		continuation: v.string().pipe((value) => {
			continuations += 1
			return `${value}-processed`
		}),
		run: (context) => {
			const turn = context.getTurn()
			effects.push(turn)
			switch (turn.type) {
				case 'start':
					return { status: 'pause', continuation: 'next', pause: { type: 'wait' } }
				case 'resume':
					return { status: 'success', value: `${context.getInput()}:${turn.continuation}` }
				default:
					throw new Error('Unexpected turn')
			}
		},
	})
	const { engine, store } = fixture({ entry: node })
	const admitted = await engine.admit({ node: reference, input: 'hello' })
	if (!admitted.ok) throw new Error('Expected admission')
	const id = admitted.value.id
	const paused = await consumeRound(engine, store, id, 0)
	expect(paused?.call.settled).toBeUndefined()
	expect(paused?.rounds[0]?.settled?.outcome).toEqual({
		status: 'pause',
		continuation: 'next-processed',
		pause: { type: 'wait' },
	})
	expect(await store.getWakeupIntents()).toEqual([])
	expect(await Promise.all([engine.resume(id, 0), engine.resume(id, 0)])).toEqual([
		{ ok: true, value: true },
		{ ok: true, value: false },
	])
	const terminal = await consumeRound(engine, store, id, 1)
	expect(terminal?.call.settled?.outcome).toEqual({ status: 'success', value: 'HELLO:next-processed' })
	expect(terminal?.rounds[1]?.settled?.outcome).toEqual(terminal?.call.settled?.outcome)
	expect(effects).toEqual([{ type: 'start' }, { type: 'resume', continuation: 'next-processed' }])
	expect(preparations).toBe(1)
	expect(continuations).toBe(1)
	expect(await engine.resume(id, 1)).toEqual({ ok: true, value: false })
	expect(await engine.resume(id, 99)).toEqual({
		ok: false,
		error: { type: 'not-found', target: { type: 'round', callId: id, roundOrder: 99 } },
	})
})

it('registers scheduled settlement atomically and gates delivery by original execution time including equality', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000)
	const node = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: (context) =>
			context.getTurn().type === 'start'
				? { status: 'pause', continuation: 'next', pause: { type: 'schedule', duration: 100 } }
				: { status: 'success', value: 'done' },
	})
	const { engine, store } = fixture({ entry: node })
	const originalSave = store.saveRoundExecuted
	store.saveRoundExecuted = async (...args) => {
		await originalSave(...args)
		clock.mockReturnValue(10_050)
	}
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		const id = admitted.value.id
		const paused = await consumeRound(engine, store, id, 0)
		expect(paused?.rounds[0]).toMatchObject({
			executed: { at: new Date(10_000) },
			settled: { at: new Date(10_050) },
		})
		expect(await store.getWakeupIntents()).toEqual([{ callId: id, roundOrder: 0 }])
		clock.mockReturnValue(10_099)
		expect(await engine.resume(id, 0)).toEqual({ ok: true, value: false })
		clock.mockReturnValue(10_100)
		expect(await engine.resume(id, 0)).toEqual({ ok: true, value: true })
		expect((await store.getCallWithRounds(id))?.rounds[1]?.queued.at).toEqual(new Date(10_100))
		expect(await engine.resume(id, 0)).toEqual({ ok: true, value: false })
		expect((await consumeRound(engine, store, id, 1))?.call.settled?.outcome).toEqual({
			status: 'success',
			value: 'done',
		})
	} finally {
		store.saveRoundExecuted = originalSave
		clock.mockRestore()
	}
})

it('rolls back scheduled settlement when wakeup registration fails', async () => {
	const node = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: () => ({ status: 'pause', continuation: 'next', pause: { type: 'schedule', duration: 100 } }),
	})
	const { engine, store } = fixture({ entry: node })
	const admitted = await engine.admit({ node: reference })
	if (!admitted.ok) throw new Error('Expected admission')
	const originalWakeup = store.scheduleWakeup
	store.scheduleWakeup = async (...args) => {
		await originalWakeup(...args)
		throw new Error('wakeup precommit failure')
	}
	const runtime = runtimeHarness(engine, store)
	try {
		expect(await runtime.enterClaimedWork((claim) => runtime.runInitialRoot(claim))).toMatchObject({
			ok: true,
			value: { status: 'entered', value: { ok: false, error: { type: 'storage' } } },
		})
		const snapshot = await store.getCallWithRounds(admitted.value.id)
		expect(snapshot?.rounds[0]?.settled).toBeUndefined()
		expect(snapshot?.call.settled).toBeUndefined()
		expect(await store.getWakeupIntents()).toEqual([])
	} finally {
		store.scheduleWakeup = originalWakeup
	}
})

it('admits keyed children atomically and joins concurrent terminal siblings before one parent resume', async () => {
	const childrenStarted = deferred()
	const releaseChildren = deferred()
	let started = 0
	const outcomes: unknown[] = []
	const child = Node.from({
		input: v.string(),
		output: v.string(),
		run: async (context) => {
			started += 1
			if (started === 2) childrenStarted.resolve()
			await releaseChildren.promise
			return { status: 'success', value: context.getInput() }
		},
	})
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: async (context) => {
			if (context.getTurn().type === 'start')
				return {
					status: 'pause',
					continuation: 'joined',
					pause: {
						type: 'call',
						children: {
							left: { node: { ...reference, node: 'child' }, input: 'left' },
							right: { node: { ...reference, node: 'child' }, input: 'right' },
						},
					},
				}
			outcomes.push(await context.getChildOutcome('left'), await context.getChildOutcome('right'))
			return { status: 'success', value: 'joined' }
		},
	})
	const { engine, store } = fixture({ entry: parent, child })
	const admitted = await engine.admit({ node: reference })
	if (!admitted.ok) throw new Error('Expected parent admission')
	const consumers = [engine.consume(), engine.consume()]
	const failure = Promise.race(
		consumers.map((consumer) =>
			consumer.then(() => {
				throw new Error('Consumer exited before join')
			}),
		),
	)
	try {
		await Promise.race([childrenStarted.promise, failure])
		const children = await store.getChildCalls(admitted.value.id)
		expect(children.map((call) => call.tree)).toEqual([
			[{ id: admitted.value.id, from: 0, key: 'left' }],
			[{ id: admitted.value.id, from: 0, key: 'right' }],
		])
		expect(children.every((call) => call.admitted.node.version === 'v1')).toBe(true)
		expect(await engine.resume(admitted.value.id, 0)).toEqual({ ok: true, value: false })
		releaseChildren.resolve()
		await Promise.race([
			vi.waitFor(async () => expect((await store.getCall(admitted.value.id))?.settled).toBeDefined()),
			failure,
		])
		const history = await store.getCallWithRounds(admitted.value.id)
		expect(history?.rounds).toHaveLength(2)
		expect(history?.call.settled?.outcome).toEqual({ status: 'success', value: 'joined' })
		expect(outcomes).toEqual([
			{ ok: true, value: { status: 'success', value: 'left' } },
			{ ok: true, value: { status: 'success', value: 'right' } },
		])
		expect(started).toBe(2)
	} finally {
		releaseChildren.resolve()
		engine.stopTestConsumers()
		await Promise.all(consumers)
	}
})

it('returns every child resolution failure in request order without admitting a partial family', async () => {
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: () => ({
			status: 'pause',
			continuation: 'next',
			pause: {
				type: 'call',
				children: {
					first: { node: { ...reference, node: 'missing-first' } },
					second: { node: { ...reference, node: 'missing-second' } },
				},
			},
		}),
	})
	const { engine, store } = fixture({ entry: parent })
	const admitted = await engine.admit({ node: reference })
	if (!admitted.ok) throw new Error('Expected admission')
	const terminal = await consumeRound(engine, store, admitted.value.id, 0)
	const outcome = terminal?.call.settled?.outcome
	if (outcome?.status !== 'failure' || outcome.error.code !== 'child-resolution')
		throw new Error('Expected child resolution failure')
	expect(outcome.error.failures.map((entry) => entry.key)).toEqual(['first', 'second'])
	expect(await store.getChildCalls(admitted.value.id)).toEqual([])
})

it('recovers saved execution without authored replay after settlement failure', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
	let effects = 0
	const node = Node.from({
		output: v.string(),
		run: () => {
			effects += 1
			return { status: 'success', value: 'saved' }
		},
	})
	const { engine, store } = fixture({ entry: node })
	const originalSettlement = store.saveRoundSettled
	store.saveRoundSettled = async (...args) => {
		await originalSettlement(...args)
		throw new Error('settlement rollback')
	}
	const runtime = runtimeHarness(engine, store)
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		await runtime.enterClaimedWork((claim) => runtime.runInitialRoot(claim))
		expect(effects).toBe(1)
		expect((await store.getCallWithRounds(admitted.value.id))?.rounds[0]?.settled).toBeUndefined()
		store.saveRoundSettled = originalSettlement
		clock.mockReturnValue(61_000)
		const recovered = await consumeRound(engine, store, admitted.value.id, 1)
		expect(recovered?.rounds).toHaveLength(2)
		expect(recovered?.call.settled?.outcome).toEqual({ status: 'success', value: 'saved' })
		expect(recovered?.rounds[1]).not.toHaveProperty('executed')
		expect(effects).toBe(1)
	} finally {
		store.saveRoundSettled = originalSettlement
		clock.mockRestore()
	}
})

it('interrupts prepared work without a saved return and never replays the authored effect', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
	let effects = 0
	const node = Node.from({
		output: v.string(),
		run: () => {
			effects += 1
			return { status: 'success', value: 'uncertain' }
		},
	})
	const { engine, store } = fixture({ entry: node })
	const original = store.saveRoundExecuted
	store.saveRoundExecuted = async (...args) => {
		await original(...args)
		throw new Error('execution checkpoint rollback')
	}
	const runtime = runtimeHarness(engine, store)
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		await runtime.enterClaimedWork((claim) => runtime.runInitialRoot(claim))
		store.saveRoundExecuted = original
		clock.mockReturnValue(61_000)
		const recovered = await consumeRound(engine, store, admitted.value.id, 1)
		expect(recovered?.call.settled?.outcome).toEqual({ status: 'failure', error: { code: 'interrupted' } })
		expect(recovered?.rounds.every((round) => !('executed' in round))).toBe(true)
		expect(effects).toBe(1)
	} finally {
		store.saveRoundExecuted = original
		clock.mockRestore()
	}
})

it('rejects parent-wide duplicate keys before child Source I/O on a later Round', async () => {
	let childSelections = 0
	const child = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'child' }) })
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: () => ({
			status: 'pause',
			continuation: 'next',
			pause: { type: 'call', children: { key: { node: { ...reference, node: 'child' } } } },
		}),
	})
	const { engine, store } = fixture({ entry: parent, child })
	const resolver = (engine as unknown as { resolver: NodeResolver }).resolver
	const original = resolver.resolve.bind(resolver)
	resolver.resolve = async (request) => {
		if (request.node === 'child') childSelections += 1
		return original(request)
	}
	const admitted = await engine.admit({ node: reference })
	if (!admitted.ok) throw new Error('Expected admission')
	const consumer = runtimeHarness(engine, store).consume().run()
	try {
		await vi.waitFor(async () => expect((await store.getCall(admitted.value.id))?.settled).toBeDefined())
		expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({
			status: 'failure',
			error: { code: 'child-duplicate', keys: ['key'] },
		})
		expect(childSelections).toBe(1)
		expect(await store.getChildCalls(admitted.value.id)).toHaveLength(1)
	} finally {
		engine.stopTestConsumers()
		await consumer
		resolver.resolve = original
	}
})

it('retains the original schedule across repeated recovery losses and never consumes a newer pause with stale delivery', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
	const turns: string[] = []
	const node = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: (context) => {
			const turn = context.getTurn()
			turns.push(turn.type)
			if (turn.type === 'start')
				return { status: 'pause', continuation: 'scheduled', pause: { type: 'schedule', duration: 200_000 } }
			if (turn.continuation === 'scheduled')
				return { status: 'pause', continuation: 'waiting', pause: { type: 'wait' } }
			return { status: 'success', value: 'done' }
		},
	})
	const { engine, store } = fixture({ entry: node })
	const save = store.saveRoundSettled
	store.saveRoundSettled = async (...args) => {
		await save(...args)
		throw new Error('uncommitted settlement')
	}
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		const id = admitted.value.id
		await attempt(engine, store, engine.testResolver)
		clock.mockReturnValue(61_000)
		await runtime(engine, store, engine.testResolver).reconcile()
		await attempt(engine, store, engine.testResolver)
		clock.mockReturnValue(121_000)
		await Promise.all([
			runtime(engine, store, engine.testResolver).reconcile(),
			runtime(engine, store, engine.testResolver).reconcile(),
		])
		store.saveRoundSettled = save
		await attempt(engine, store, engine.testResolver)
		const recovered = await store.getCallWithRounds(id)
		expect(recovered?.rounds).toHaveLength(3)
		expect(recovered?.rounds[0]?.executed?.at).toEqual(new Date(1_000))
		expect(recovered?.rounds.slice(1).every((round) => round.executed === undefined)).toBe(true)
		expect(await store.getWakeupIntents()).toEqual([{ callId: id, roundOrder: 2 }])
		clock.mockReturnValue(200_999)
		expect(await engine.resume(id, 2)).toEqual({ ok: true, value: false })
		clock.mockReturnValue(201_000)
		expect(await engine.resume(id, 2)).toEqual({ ok: true, value: true })
		await attempt(engine, store, engine.testResolver)
		expect(await engine.resume(id, 2)).toEqual({ ok: true, value: false })
		expect((await store.getCallWithRounds(id))?.rounds).toHaveLength(4)
		expect(await engine.resume(id, 3)).toEqual({ ok: true, value: true })
		await attempt(engine, store, engine.testResolver)
		expect((await store.getCall(id))?.settled?.outcome).toEqual({ status: 'success', value: 'done' })
		expect(turns).toEqual(['start', 'resume', 'resume'])
	} finally {
		store.saveRoundSettled = save
		clock.mockRestore()
	}
})

it('prepares unprepared replacement work once after an operational pinned-load failure', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
	let preparations = 0
	let effects = 0
	const node = Node.from({
		input: v.string().pipe((value) => {
			preparations += 1
			return value.toUpperCase()
		}),
		output: v.string(),
		run: (context) => {
			effects += 1
			return { status: 'success', value: context.getInput() }
		},
	})
	const { engine, store } = fixture({ entry: node })
	const resolver = runtime(engine, store, engine.testResolver).resolver
	const load = resolver.load.bind(resolver)
	try {
		const admitted = await engine.admit({ node: reference, input: 'value' })
		if (!admitted.ok) throw new Error('Expected admission')
		resolver.load = () => Promise.reject(new Error('operational load failure'))
		expect(await attempt(engine, store, engine.testResolver)).toMatchObject({
			ok: true,
			value: { value: { ok: false, error: { type: 'storage' } } },
		})
		expect((await store.getCall(admitted.value.id))?.prepared).toBeUndefined()
		resolver.load = load
		clock.mockReturnValue(61_000)
		await runtime(engine, store, engine.testResolver).reconcile()
		await attempt(engine, store, engine.testResolver)
		expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({
			status: 'success',
			value: 'VALUE',
		})
		expect(preparations).toBe(1)
		expect(effects).toBe(1)
	} finally {
		resolver.load = load
		clock.mockRestore()
	}
})

it('rolls back the entire child family and recovers admission with replacement-Round provenance before child preparation', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
	let preparations = 0
	let parentEffects = 0
	const child = Node.from({
		input: v.string().pipe((value) => {
			preparations += 1
			return value
		}),
		output: v.string(),
		run: (context) => ({ status: 'success', value: context.getInput() }),
	})
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: () => {
			parentEffects += 1
			return {
				status: 'pause',
				continuation: 'next',
				pause: {
					type: 'call',
					children: {
						first: { node: { ...reference, node: 'child' }, input: 'first' },
						second: { node: { ...reference, node: 'child' }, input: 'second' },
					},
				},
			}
		},
	})
	const { engine, store } = fixture({ entry: parent, child })
	const create = store.createCall
	let creates = 0
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		store.createCall = async (data) => {
			const id = await create(data)
			creates += 1
			if (creates === 2) throw new Error('second child rollback')
			return id
		}
		await attempt(engine, store, engine.testResolver)
		expect(await store.getChildCalls(admitted.value.id)).toEqual([])
		expect((await store.getCallWithRounds(admitted.value.id))?.rounds[0]?.settled).toBeUndefined()
		store.createCall = create
		clock.mockReturnValue(61_000)
		await runtime(engine, store, engine.testResolver).reconcile()
		await attempt(engine, store, engine.testResolver)
		const children = await store.getChildCalls(admitted.value.id)
		expect(children.map((entry) => entry.tree)).toEqual(
			['first', 'second'].map((key) => [{ id: admitted.value.id, from: 1, key }]),
		)
		expect(children.every((entry) => entry.prepared === undefined && entry.admitted.node.version === 'v1')).toBe(
			true,
		)
		expect(preparations).toBe(0)
		expect(parentEffects).toBe(1)
		await attempt(engine, store, engine.testResolver)
		expect(preparations).toBe(1)
	} finally {
		store.createCall = create
		clock.mockRestore()
	}
})

it('retains request order despite reversed resolution completion and gives final duplicates precedence over failed resolution', async () => {
	const firstEntered = deferred()
	const releaseFirst = deferred()
	const secondCompleted = deferred()
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: () => ({
			status: 'pause',
			continuation: 'next',
			pause: {
				type: 'call',
				children: {
					first: { node: { ...reference, node: 'missing-first' } },
					second: { node: { ...reference, node: 'missing-second' } },
				},
			},
		}),
	})
	const { engine, store } = fixture({ entry: parent })
	const resolver = runtime(engine, store, engine.testResolver).resolver
	const resolve = resolver.resolve.bind(resolver)
	const completions: string[] = []
	resolver.resolve = async (request) => {
		if (request.node === 'missing-first') {
			firstEntered.resolve()
			await releaseFirst.promise
		}
		const result = await resolve(request)
		if (request.node.startsWith('missing-')) completions.push(request.node)
		if (request.node === 'missing-second') secondCompleted.resolve()
		return result
	}
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		const pending = attempt(engine, store, engine.testResolver)
		await Promise.race([
			Promise.all([firstEntered.promise, secondCompleted.promise]),
			pending.then(() => {
				throw new Error('Attempt ended before child resolution stage')
			}),
		])
		await store.tx(() =>
			store.createCall({
				node: { ...reference, version: 'v1' },
				tree: [{ id: admitted.value.id, from: 0, key: 'second' }],
			}),
		)
		releaseFirst.resolve()
		await pending
		expect(completions).toEqual(['missing-second', 'missing-first'])
		expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({
			status: 'failure',
			error: { code: 'child-duplicate', keys: ['second'] },
		})
		expect(await store.getChildCalls(admitted.value.id)).toHaveLength(1)
	} finally {
		releaseFirst.resolve()
		resolver.resolve = resolve
	}
})

it.each(['executed', 'settled', 'resume'] as const)(
	'reads back a real commit-then-throw at %s without fabricating success or replay',
	async (boundary) => {
		const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
		let effects = 0
		const node = Node.from({
			output: v.string(),
			continuation: v.string(),
			run: (context) => {
				effects += 1
				return boundary === 'resume' && context.getTurn().type === 'start'
					? { status: 'pause', continuation: 'next', pause: { type: 'wait' } }
					: { status: 'success', value: 'done' }
			},
		})
		const { engine, store } = fixture({ entry: node })
		const tx = store.tx
		const execute = store.saveRoundExecuted
		const settle = store.saveCallSettled
		const create = store.createRound
		let marked = false
		let faulted = false
		try {
			const admitted = await engine.admit({ node: reference })
			if (!admitted.ok) throw new Error('Expected admission')
			store.saveRoundExecuted = async (...args) => {
				await execute(...args)
				if (boundary === 'executed') marked = true
			}
			store.saveCallSettled = async (...args) => {
				await settle(...args)
				if (boundary === 'settled') marked = true
			}
			store.createRound = async (...args) => {
				await create(...args)
				if (boundary === 'resume') marked = true
			}
			store.tx = async (callback) => {
				const value = await tx(callback)
				if (marked && !faulted) {
					faulted = true
					throw new Error('response lost after commit')
				}
				return value
			}
			const result = await attempt(engine, store, engine.testResolver)
			if (boundary === 'resume') {
				expect(await engine.resume(admitted.value.id, 0)).toEqual({ ok: false, error: { type: 'storage' } })
				expect((await store.getCallWithRounds(admitted.value.id))?.rounds).toHaveLength(2)
				expect(await engine.resume(admitted.value.id, 0)).toEqual({ ok: true, value: false })
				await attempt(engine, store, engine.testResolver)
				expect(effects).toBe(2)
			} else {
				expect(result).toMatchObject({ ok: true, value: { value: { ok: false, error: { type: 'storage' } } } })
				clock.mockReturnValue(61_000)
				await runtime(engine, store, engine.testResolver).reconcile()
				await attempt(engine, store, engine.testResolver)
				expect(effects).toBe(1)
			}
			expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({
				status: 'success',
				value: 'done',
			})
			expect(faulted).toBe(true)
		} finally {
			store.tx = tx
			store.saveRoundExecuted = execute
			store.saveCallSettled = settle
			store.createRound = create
			clock.mockRestore()
		}
	},
)

it.each(['left', 'right'] as const)(
	'joins %s first, counts terminal errors and atomically contends with public resume',
	async (first) => {
		const other = first === 'left' ? 'right' : 'left'
		const entered = { left: deferred(), right: deferred() }
		const release = { left: deferred(), right: deferred() }
		const child = Node.from({
			input: v.string(),
			output: v.string(),
			error: v.string(),
			run: async (context) => {
				const key = context.getInput()
				if (key !== 'left' && key !== 'right') throw new Error('Unexpected key')
				entered[key].resolve()
				await release[key].promise
				return key === first
					? { status: 'error', error: key }
					: { status: 'failure', error: { code: 'execution', phase: 'execute' } }
			},
		})
		const observed: unknown[] = []
		const parent = Node.from({
			output: v.string(),
			continuation: v.string(),
			run: async (context) => {
				if (context.getTurn().type === 'start')
					return {
						status: 'pause',
						continuation: 'joined',
						pause: {
							type: 'call',
							children: {
								left: { node: { ...reference, node: 'child' }, input: 'left' },
								right: { node: { ...reference, node: 'child' }, input: 'right' },
							},
						},
					}
				observed.push(await context.getChildOutcome(first), await context.getChildOutcome(other))
				return { status: 'success', value: 'parent interprets failures' }
			},
		})
		const { engine, store } = fixture({ entry: parent, child })
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		await attempt(engine, store, engine.testResolver)
		const children = await store.getChildCalls(admitted.value.id)
		const firstId = children.find((entry) => entry.tree.at(-1)?.key === first)?.id
		const otherId = children.find((entry) => entry.tree.at(-1)?.key === other)?.id
		if (!firstId || !otherId) throw new Error('Missing admitted children')
		const attempts = [attempt(engine, store, engine.testResolver), attempt(engine, store, engine.testResolver)]
		const completedEarly = Promise.race(attempts).then(() => {
			throw new Error('Child attempt ended before release')
		})
		const save = store.saveCallSettled
		const staged = deferred()
		const commit = deferred()
		try {
			await Promise.race([Promise.all([entered.left.promise, entered.right.promise]), completedEarly])
			release[first].resolve()
			await vi.waitFor(async () => expect((await store.getCall(firstId))?.settled).toBeDefined())
			expect(await engine.resume(admitted.value.id, 0)).toEqual({ ok: true, value: false })
			expect((await store.getCallWithRounds(admitted.value.id))?.rounds).toHaveLength(1)
			store.saveCallSettled = async (...args) => {
				await save(...args)
				if (args[0] === otherId) {
					staged.resolve()
					await commit.promise
				}
			}
			release[other].resolve()
			await staged.promise
			const resumes = [engine.resume(admitted.value.id, 0), engine.resume(admitted.value.id, 0)]
			commit.resolve()
			await Promise.all(attempts)
			expect(await Promise.all(resumes)).toEqual([
				{ ok: true, value: false },
				{ ok: true, value: false },
			])
			expect((await store.getCallWithRounds(admitted.value.id))?.rounds).toHaveLength(2)
			await attempt(engine, store, engine.testResolver)
			expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({
				status: 'success',
				value: 'parent interprets failures',
			})
			expect(observed).toEqual([
				{ ok: true, value: { status: 'error', error: first } },
				{ ok: true, value: { status: 'failure', error: { code: 'execution', phase: 'execute' } } },
			])
		} finally {
			release.left.resolve()
			release.right.resolve()
			commit.resolve()
			await Promise.allSettled(attempts)
			store.saveCallSettled = save
		}
	},
)

it('keeps a paused child pending and joins its later terminal Round without filtering provenance', async () => {
	let parentEffects = 0
	const child = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: (context) =>
			context.getTurn().type === 'start'
				? { status: 'pause', continuation: 'later', pause: { type: 'wait' } }
				: { status: 'success', value: 'child terminal' },
	})
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: (context) => {
			parentEffects += 1
			return context.getTurn().type === 'start'
				? {
						status: 'pause',
						continuation: 'joined',
						pause: { type: 'call', children: { key: { node: { ...reference, node: 'child' } } } },
					}
				: { status: 'success', value: 'joined' }
		},
	})
	const { engine, store } = fixture({ entry: parent, child })
	const admitted = await engine.admit({ node: reference })
	if (!admitted.ok) throw new Error('Expected admission')
	await attempt(engine, store, engine.testResolver)
	await attempt(engine, store, engine.testResolver)
	const childCall = (await store.getChildCalls(admitted.value.id))[0]
	if (!childCall) throw new Error('Expected admitted child')
	expect(childCall.settled).toBeUndefined()
	expect(await engine.resume(admitted.value.id, 0)).toEqual({ ok: true, value: false })
	expect(await engine.resume(childCall.id, 0)).toEqual({ ok: true, value: true })
	await attempt(engine, store, engine.testResolver)
	expect((await store.getCallWithRounds(admitted.value.id))?.rounds).toHaveLength(2)
	await attempt(engine, store, engine.testResolver)
	expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({ status: 'success', value: 'joined' })
	expect(parentEffects).toBe(2)
})

it('does not reuse consumed original execution when an ordinary resumed Round loses its return', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
	let effects = 0
	const node = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: (context) => {
			effects += 1
			return context.getTurn().type === 'start'
				? { status: 'pause', continuation: 'next', pause: { type: 'wait' } }
				: { status: 'success', value: 'uncertain' }
		},
	})
	const { engine, store } = fixture({ entry: node })
	const settle = store.saveRoundSettled
	const execute = store.saveRoundExecuted
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		store.saveRoundSettled = async (...args) => {
			await settle(...args)
			throw new Error('initial settlement rollback')
		}
		await attempt(engine, store, engine.testResolver)
		store.saveRoundSettled = settle
		clock.mockReturnValue(61_000)
		await runtime(engine, store, engine.testResolver).reconcile()
		await attempt(engine, store, engine.testResolver)
		expect(await engine.resume(admitted.value.id, 1)).toEqual({ ok: true, value: true })
		store.saveRoundExecuted = async (...args) => {
			await execute(...args)
			throw new Error('resumed return rollback')
		}
		await attempt(engine, store, engine.testResolver)
		store.saveRoundExecuted = execute
		clock.mockReturnValue(121_000)
		await runtime(engine, store, engine.testResolver).reconcile()
		await attempt(engine, store, engine.testResolver)
		expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({
			status: 'failure',
			error: { code: 'interrupted' },
		})
		expect((await store.getCallWithRounds(admitted.value.id))?.rounds).toHaveLength(4)
		expect(effects).toBe(2)
	} finally {
		store.saveRoundSettled = settle
		store.saveRoundExecuted = execute
		clock.mockRestore()
	}
})

it.each(['renewal', 'settlement', 'successor'] as const)(
	'defeats stale expired discovery after a competing %s',
	async (change) => {
		const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
		const node = Node.from({ output: v.string(), run: () => ({ status: 'success', value: 'done' }) })
		const { engine, store } = fixture({ entry: node })
		const resolver = runtime(engine, store, engine.testResolver).resolver
		const load = resolver.load.bind(resolver)
		const discover = store.getClaimedRounds
		try {
			const admitted = await engine.admit({ node: reference })
			if (!admitted.ok) throw new Error('Expected admission')
			resolver.load = () => Promise.reject(new Error('stop before preparation'))
			await attempt(engine, store, engine.testResolver)
			resolver.load = load
			clock.mockReturnValue(61_000)
			const expired = await discover()
			expect(expired).toEqual([{ callId: admitted.value.id, order: 0 }])
			const claim = (await store.getCallWithRounds(admitted.value.id))?.rounds[0]?.claimed
			if (!claim) throw new Error('Expected real claim')
			clock.mockReturnValue(2_000)
			await store.tx(async () => {
				switch (change) {
					case 'renewal':
						await store.saveRoundHeartbeat(admitted.value.id, 0, claim.token, 60_000)
						break
					case 'settlement': {
						const terminal = { status: 'failure' as const, error: { code: 'interrupted' as const } }
						await store.saveRoundSettled(admitted.value.id, 0, claim.token, terminal)
						await store.saveCallSettled(admitted.value.id, 0, claim.token, terminal)
						break
					}
					case 'successor':
						await store.createRound(admitted.value.id, 1)
						break
					default:
						throw new Error('Unexpected change')
				}
			})
			clock.mockReturnValue(61_000)
			store.getClaimedRounds = () => Promise.resolve(expired)
			await Promise.all([
				runtime(engine, store, engine.testResolver).reconcile(),
				runtime(engine, store, engine.testResolver).reconcile(),
			])
			expect((await store.getCallWithRounds(admitted.value.id))?.rounds).toHaveLength(
				change === 'successor' ? 2 : 1,
			)
		} finally {
			resolver.load = load
			store.getClaimedRounds = discover
			clock.mockRestore()
		}
	},
)

it('reconciles on real cadence while physically busy without taking a second assignment after logical expiry', async () => {
	const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000)
	const entered = deferred()
	const release = deferred()
	const nextSettled = deferred()
	const firstSettled = deferred()
	const effects: string[] = []
	const node = Node.from({
		input: v.string(),
		output: v.string(),
		run: async (context) => {
			effects.push(context.getInput())
			if (context.getInput() === 'busy') {
				entered.resolve()
				await release.promise
			}
			return { status: 'success', value: context.getInput() }
		},
	})
	const { engine, store } = fixture({ entry: node })
	const first = await engine.admit({ node: reference, input: 'busy' })
	if (!first.ok) throw new Error('Expected admission')
	const save = store.saveCallSettled
	store.saveCallSettled = async (...args) => {
		await save(...args)
		if (args[3].status === 'success') nextSettled.resolve()
		if (args[0] === first.value.id) firstSettled.resolve()
	}
	const consumer = runtimeHarness(engine, store).consume().run()
	const finishedEarly = consumer.then(() => {
		throw new Error('Busy consumer ended early')
	})
	try {
		await Promise.race([entered.promise, finishedEarly])
		const second = await engine.admit({ node: reference, input: 'next' })
		if (!second.ok) throw new Error('Expected second admission')
		clock.mockReturnValue(61_000)
		await Promise.race([
			vi.waitFor(async () => expect((await store.getCallWithRounds(first.value.id))?.rounds).toHaveLength(2), {
				timeout: 2_500,
			}),
			finishedEarly,
		])
		expect(effects).toEqual(['busy'])
		expect((await store.getCallWithRounds(second.value.id))?.rounds[0]?.claimed).toBeUndefined()
		release.resolve()
		await Promise.race([Promise.all([nextSettled.promise, firstSettled.promise]), finishedEarly])
		expect((await store.getCall(second.value.id))?.settled?.outcome).toEqual({ status: 'success', value: 'next' })
		expect((await store.getCall(first.value.id))?.settled?.outcome).toEqual({
			status: 'failure',
			error: { code: 'interrupted' },
		})
		expect(effects).toEqual(['busy', 'next'])
	} finally {
		release.resolve()
		engine.stopTestConsumers()
		await consumer
		store.saveCallSettled = save
		clock.mockRestore()
	}
})

it('retains child outcomes and key scope across two parent batches then settles wait without inspecting its own children', async () => {
	const observed: unknown[] = []
	const child = Node.from({
		input: v.string(),
		output: v.string(),
		run: (context) => ({ status: 'success', value: context.getInput() }),
	})
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: async (context) => {
			const turn = context.getTurn()
			const key = turn.type === 'start' ? 'first' : turn.continuation
			if (key === 'first' || key === 'second')
				return {
					status: 'pause',
					continuation: key === 'first' ? 'second' : 'wait',
					pause: { type: 'call', children: { [key]: { node: { ...reference, node: 'child' }, input: key } } },
				}
			observed.push(
				await context.getChildOutcome('first'),
				await context.getChildOutcome('second'),
				await context.getChildOutcome('missing'),
			)
			return { status: 'pause', continuation: 'finished', pause: { type: 'wait' } }
		},
	})
	const { engine, store } = fixture({ entry: parent, child })
	const admitted = await engine.admit({ node: reference })
	if (!admitted.ok) throw new Error('Expected admission')
	await attempt(engine, store, engine.testResolver)
	await attempt(engine, store, engine.testResolver)
	await attempt(engine, store, engine.testResolver)
	await attempt(engine, store, engine.testResolver)
	const children = await store.getChildCalls(admitted.value.id)
	expect(children.map((entry) => entry.tree)).toEqual([
		[{ id: admitted.value.id, from: 0, key: 'first' }],
		[{ id: admitted.value.id, from: 1, key: 'second' }],
	])
	const getChildren = store.getChildCalls
	store.getChildCalls = () => Promise.reject(new Error('wait must not inspect its own children'))
	try {
		await attempt(engine, store, engine.testResolver)
		expect((await store.getCallWithRounds(admitted.value.id))?.rounds[2]?.settled?.outcome).toEqual({
			status: 'pause',
			continuation: 'finished',
			pause: { type: 'wait' },
		})
		expect(observed).toEqual([
			{ ok: true, value: { status: 'success', value: 'first' } },
			{ ok: true, value: { status: 'success', value: 'second' } },
			{
				ok: false,
				error: { type: 'not-found', target: { type: 'child', parent: admitted.value.id, key: 'missing' } },
			},
		])
	} finally {
		store.getChildCalls = getChildren
	}
})

it('collects failed child resolutions in request order when Sources complete in reverse order', async () => {
	const firstEntered = deferred()
	const firstRelease = deferred()
	const secondComplete = deferred()
	const parent = Node.from({
		output: v.string(),
		continuation: v.string(),
		run: () => ({
			status: 'pause',
			continuation: 'next',
			pause: {
				type: 'call',
				children: {
					first: { node: { ...reference, node: 'missing-first' } },
					second: { node: { ...reference, node: 'missing-second' } },
				},
			},
		}),
	})
	const { engine, store } = fixture({ entry: parent })
	const resolver = runtime(engine, store, engine.testResolver).resolver
	const resolve = resolver.resolve.bind(resolver)
	resolver.resolve = async (request) => {
		if (request.node === 'missing-first') {
			firstEntered.resolve()
			await firstRelease.promise
		}
		const result = await resolve(request)
		if (request.node === 'missing-second') secondComplete.resolve()
		return result
	}
	let pending: Promise<unknown> | undefined
	try {
		const admitted = await engine.admit({ node: reference })
		if (!admitted.ok) throw new Error('Expected admission')
		pending = attempt(engine, store, engine.testResolver)
		await Promise.race([
			Promise.all([firstEntered.promise, secondComplete.promise]),
			pending.then(() => {
				throw new Error('Completed before child resolution')
			}),
		])
		firstRelease.resolve()
		await pending
		const outcome = (await store.getCall(admitted.value.id))?.settled?.outcome
		if (outcome?.status !== 'failure' || outcome.error.code !== 'child-resolution')
			throw new Error('Expected resolution failure')
		expect(outcome.error.failures.map((entry) => entry.key)).toEqual(['first', 'second'])
		expect(await store.getChildCalls(admitted.value.id)).toEqual([])
	} finally {
		firstRelease.resolve()
		if (pending) await pending
		resolver.resolve = resolve
	}
})

it.each(['prepare', 'load'] as const)(
	'joins a child %s failure without executing it or failing the parent automatically',
	async (phase) => {
		let childEffects = 0
		let outcome: unknown
		const child = Node.from({
			input: v.string(),
			output: v.string(),
			run: () => {
				childEffects += 1
				return { status: 'success', value: 'unexpected' }
			},
		})
		const parent = Node.from({
			output: v.string(),
			continuation: v.string(),
			run: async (context) => {
				if (context.getTurn().type === 'start')
					return {
						status: 'pause',
						continuation: 'joined',
						pause: {
							type: 'call',
							children: { key: { node: { ...reference, node: 'child' }, input: 42 } },
						},
					}
				outcome = await context.getChildOutcome('key')
				return { status: 'success', value: 'handled' }
			},
		})
		const { engine, store } = fixture({ entry: parent, child })
		const resolver = runtime(engine, store, engine.testResolver).resolver
		const load = resolver.load.bind(resolver)
		try {
			const admitted = await engine.admit({ node: reference })
			if (!admitted.ok) throw new Error('Expected admission')
			await attempt(engine, store, engine.testResolver)
			if (phase === 'load')
				resolver.load = async (request) =>
					request.node === 'child'
						? { status: 'failure', error: { code: 'not-found', target: 'node' } }
						: load(request)
			await attempt(engine, store, engine.testResolver)
			expect((await store.getCallWithRounds(admitted.value.id))?.rounds).toHaveLength(2)
			await attempt(engine, store, engine.testResolver)
			expect((await store.getCall(admitted.value.id))?.settled?.outcome).toEqual({
				status: 'success',
				value: 'handled',
			})
			expect(outcome).toMatchObject({
				ok: true,
				value: { status: 'failure', error: { code: phase === 'load' ? 'resolution' : 'validation' } },
			})
			expect(childEffects).toBe(0)
		} finally {
			resolver.load = load
		}
	},
)
