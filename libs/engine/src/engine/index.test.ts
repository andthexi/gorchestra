import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks'
import { setImmediate as yieldTurn } from 'node:timers/promises'

import type { SourceResult } from '@gorchestra/nodes'
import { Node, NodeResolver, Source } from '@gorchestra/nodes'
import { Schema } from '@gorchestra/schema'
import { s } from '@gorchestra/schema-language'
import { expect, it, vi } from 'vitest'

import { ClaimAuthorityError } from '../claim-authority/index.js'
import { createEngineTestHarness } from '../testing/engine-harness.js'
import { InMemoryStore } from '../testing/in-memory-store/index.js'
import type { CallWithRounds, Store, TerminalStoreOutcome } from '../types/index.js'
import { acquireOldest, enterClaimedWork } from './claims/index.js'
import { runInitialRoot } from './execution/index.js'
import { Engine } from './index.js'
import { inspectHistory } from './recovery/index.js'
import { appendEligibleSuccessor } from './resumption/append-eligible-successor.js'
import { failClaim, getChildOutcome, saveTerminal, settleClaim } from './settlement/index.js'
import type { ClaimScopePort, ClaimContext } from './types.js'

function deferred<Value = void>() {
	let resolve!: (value: Value) => void
	let reject!: (reason?: unknown) => void
	const promise = new Promise<Value>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise
		reject = rejectPromise
	})
	return { promise, resolve, reject }
}

type Observed<Value> = { status: 'fulfilled'; value: Value } | { status: 'rejected'; error: unknown }

function observe<Value>(promise: Promise<Value>): Promise<Observed<Value>> {
	const signal = deferred<Observed<Value>>()
	void promise.then(
		(value) => signal.resolve({ status: 'fulfilled', value }),
		(error: unknown) => signal.resolve({ status: 'rejected', error }),
	)
	return signal.promise
}

function observeFirstCompletion<Value>(attempts: Array<Promise<Value>>): Promise<Observed<Value>> {
	return Promise.race(attempts.map((attempt) => observe(attempt)))
}

async function waitForStage<Stage>(stage: Promise<Stage>, ...operations: Promise<Observed<unknown>>[]): Promise<Stage> {
	const outcome = await Promise.race([
		stage.then((value) => ({ type: 'stage' as const, value })),
		...operations.map((operation) => operation.then((result) => ({ type: 'operation' as const, result }))),
	])
	if (outcome.type === 'stage') return outcome.value
	if (outcome.result.status === 'rejected') {
		if (outcome.result.error instanceof Error) throw outcome.result.error
		throw new Error('Operation rejected before stage', { cause: outcome.result.error })
	}
	throw new Error('Operation completed before stage', { cause: outcome.result.value })
}

class FixtureSource extends Source {
	constructor(
		readonly node: ReturnType<typeof Node.from>,
		readonly onLoad: () => void | Promise<void> = () => {},
	) {
		super()
	}

	listPackages() {
		return Promise.resolve({
			status: 'success' as const,
			value: [{ id: 'pkg', description: '', defaultVersion: 'v1' }],
		})
	}

	getPackage(_packageId: string) {
		return Promise.resolve({
			status: 'success' as const,
			value: { id: 'pkg', description: '', defaultVersion: 'v1' },
		})
	}

	listVersions(_packageId: string) {
		return Promise.resolve({ status: 'success' as const, value: [{ version: 'v1', description: '' }] })
	}

	getVersion(_packageId: string, _selector?: string) {
		return Promise.resolve({ status: 'success' as const, value: { version: 'v1', description: '' } })
	}

	listNodes(_packageId: string, _version: string) {
		return Promise.resolve({ status: 'success' as const, value: [{ name: 'entry', description: '' }] })
	}

	async getNode(
		_packageId: string,
		version: string,
		_nodeName: string,
	): Promise<SourceResult<ReturnType<typeof Node.from>, 'package' | 'version' | 'node'>> {
		await this.onLoad()
		return version === 'v1' ? { status: 'success', value: this.node } : { status: 'not-found', target: 'version' }
	}
}

class TestEngine extends Engine {
	#responsibility: ReturnType<typeof createEngineTestHarness>
	#consumers = new Set<
		ReturnType<typeof createEngineTestHarness>['consumers'] extends Set<infer State> ? State : never
	>()
	readonly fixtureStore: Store
	readonly fixtureResolver: NodeResolver
	readonly fixtureHeartbeat: { intervalMs: number; timeoutMs: number }

	constructor(
		configuration: ConstructorParameters<typeof Engine>[0],
		onPublish: () => Promise<void> = async () => {},
		onSubscribe: (onWork: () => void) => Promise<() => void | Promise<void>> = () => Promise.resolve(() => {}),
	) {
		super(configuration)
		this.fixtureStore = configuration.store
		this.fixtureResolver = configuration.resolver
		this.fixtureHeartbeat = configuration.heartbeat
		this.publish = onPublish
		this.#responsibility = createEngineTestHarness(
			configuration.store,
			configuration.resolver,
			configuration.heartbeat,
			onPublish,
			onSubscribe,
		)
		const originalSubscribe = this.#responsibility.subscribe
		this.#responsibility.subscribe = async (onWork) => {
			const stop = await originalSubscribe(onWork)
			const consumerState = [...this.#responsibility.consumers].at(-1)
			if (consumerState) this.#consumers.add(consumerState)
			return stop
		}
	}

	protected publish: () => Promise<void> = async () => {}
	protected subscribe = (onWork: () => void): Promise<() => void | Promise<void>> =>
		this.#responsibility.subscribe(onWork)
	override consume = async (): Promise<void> => {
		const consumer = createConsumerTest(this)
		this.#consumers.add(consumer.state)
		try {
			await consumer.run()
		} finally {
			this.#consumers.delete(consumer.state)
		}
	}
	stopTestConsumers = () => {
		for (const state of this.#consumers) state.stop()
	}

	get testResponsibility() {
		return this.#responsibility
	}

	fixturePublish = () => this.publish()
	fixtureSubscribe = (onWork: () => void) => this.subscribe(onWork)
}

function createNode(onRun: () => void = () => {}) {
	return Node.from({
		input: s.string(),
		output: s.string(),
		run: (context) => {
			onRun()
			return { status: 'success', value: context.getInput() }
		},
	})
}

function createResolver(node: ReturnType<typeof Node.from>, onLoad?: () => void | Promise<void>) {
	return new NodeResolver({ sources: { catalog: new FixtureSource(node, onLoad) } })
}

function createEngine(
	store: Store,
	resolver: NodeResolver,
	onPublish?: () => Promise<void>,
	heartbeat = { intervalMs: 30_000, timeoutMs: 60_000 },
	onSubscribe?: (onWork: () => void) => Promise<() => void | Promise<void>>,
) {
	return new TestEngine({ store, resolver, heartbeat }, onPublish, onSubscribe)
}

const rootReference = { source: 'catalog', package: 'pkg', node: 'entry' } as const

async function createAdmittedRoot(
	node: ReturnType<typeof Node.from>,
	input: string | number,
	runnerResolver: NodeResolver = createResolver(node),
	heartbeat = { intervalMs: 30_000, timeoutMs: 60_000 },
) {
	const store = new InMemoryStore()
	const admissionEngine = createEngine(store, createResolver(node), undefined, heartbeat)
	const admitted = await admissionEngine.admit({ node: rootReference, input })
	if (!admitted.ok) throw new Error('Expected committed root admission')
	const engine = createEngine(store, runnerResolver, undefined, heartbeat)
	return {
		store,
		engine,
		id: admitted.value.id,
	}
}

async function enterActualInitialRoot(
	store: Store,
	resolver: NodeResolver,
	heartbeat = { intervalMs: 30_000, timeoutMs: 60_000 },
	onClaim?: (claim: ClaimContext) => void,
) {
	return enterClaimedWork(store, heartbeat, (claim) => {
		onClaim?.(claim)
		return runInitialRoot(claim, executionDependencies(store, resolver))
	})
}

function executionDependencies(store: Store, resolver: NodeResolver) {
	const appendSuccessor = (snapshot: CallWithRounds, order: number) => appendEligibleSuccessor(store, snapshot, order)
	const save = (claim: ClaimContext, outcome: TerminalStoreOutcome) =>
		saveTerminal(store, claim, outcome, appendSuccessor, inspectHistory)
	const settle = (
		claim: ClaimContext,
		node: Parameters<typeof settleClaim>[3],
		raw: Parameters<typeof settleClaim>[4],
	) => settleClaim(store, resolver, claim, node, raw, appendSuccessor, inspectHistory)
	return {
		store,
		resolver,
		inspectHistory,
		settleClaim: settle,
		failClaim: (claim: ClaimContext, outcome: Parameters<typeof failClaim>[1]) => failClaim(claim, outcome, save),
		getChildOutcome: (claim: ClaimContext, key: string) => getChildOutcome(store, claim, key, inspectHistory),
	}
}

function expectTerminalPair(snapshot: Awaited<ReturnType<Store['getCallWithRounds']>>, outcome: unknown) {
	expect(snapshot).not.toBeNull()
	if (!snapshot) throw new Error('Expected authoritative Call history')
	const round = snapshot.rounds[0]
	expect(snapshot.rounds).toHaveLength(1)
	expect(round?.settled?.outcome).toEqual(outcome)
	expect(snapshot.call.settled?.outcome).toEqual(outcome)
	expect(snapshot.call.settled?.outcome).toEqual(round?.settled?.outcome)
	expect(round?.settled?.at).toBeInstanceOf(Date)
	expect(snapshot.call.settled?.at).toBeInstanceOf(Date)
	expect(round?.queued.at).toEqual(snapshot.call.admitted.at)
}

it('commits root admission with the exact pinned reference and absent-versus-null input without authored work', async () => {
	let executions = 0
	const node = createNode(() => {
		executions += 1
	})
	const store = new InMemoryStore()
	const engine = createEngine(store, createResolver(node))
	const absent = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' } })
	const presentNull = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: null })

	expect(absent.ok).toBe(true)
	expect(presentNull.ok).toBe(true)
	if (!absent.ok || !presentNull.ok) throw new Error('Expected committed admissions')
	const absentSnapshot = await store.getCallWithRounds(absent.value.id)
	const nullSnapshot = await store.getCallWithRounds(presentNull.value.id)
	expect(absentSnapshot?.call).toMatchObject({
		id: absent.value.id,
		tree: [],
		admitted: { node: { source: 'catalog', package: 'pkg', node: 'entry', version: 'v1' } },
	})
	expect(absentSnapshot?.call.admitted).not.toHaveProperty('input')
	expect(nullSnapshot?.call.admitted).toHaveProperty('input', null)
	expect(absentSnapshot?.call.admitted.at).toBeInstanceOf(Date)
	expect(absentSnapshot?.rounds).toHaveLength(1)
	expect(absentSnapshot?.rounds[0]).toMatchObject({ callId: absent.value.id, order: 0 })
	expect(absentSnapshot?.rounds[0]?.queued.at).toEqual(absentSnapshot?.call.admitted.at)
	expect(absentSnapshot?.rounds[0]?.claimed).toBeUndefined()
	expect(absentSnapshot?.rounds[0]?.settled).toBeUndefined()
	expect(absentSnapshot?.call).not.toHaveProperty('prepared')
	expect(absentSnapshot?.call).not.toHaveProperty('settled')
	expect(executions).toBe(0)
})

it('does not return admission success or expose staged state before the real Store commit', async () => {
	const store = new InMemoryStore()
	const node = createNode()
	const staged = deferred<string>()
	const release = deferred()
	const originalCreateCall = store.createCall
	store.createCall = async (data) => {
		const id = await originalCreateCall(data)
		staged.resolve(id)
		await release.promise
		return id
	}
	const engine = createEngine(store, createResolver(node))
	let responseFinished = false
	const admission = engine
		.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'held' })
		.then((result) => {
			responseFinished = true
			return result
		})
	const admissionResult = observe(admission)
	const observer = new AsyncResource('Admission observer')
	const reads: Array<Promise<unknown>> = []
	try {
		const id = await waitForStage(staged.promise, admissionResult)
		let readComplete = false
		const externalRead = observer
			.runInAsyncScope(() => store.getCallWithRounds(id))
			.then((snapshot) => {
				readComplete = true
				return snapshot
			})
		reads.push(externalRead)
		await Promise.resolve()
		expect(responseFinished).toBe(false)
		expect(readComplete).toBe(false)
		release.resolve()
		const result = await admission
		const snapshot = await externalRead
		expect(result.ok).toBe(true)
		expect(snapshot?.rounds).toHaveLength(1)
	} finally {
		release.resolve()
		try {
			await Promise.allSettled([admission, ...reads])
		} finally {
			store.createCall = originalCreateCall
			observer.emitDestroy()
		}
	}
})

it('forwards the original work-entry rejection before stage and drains its committed scope', async () => {
	const store = new InMemoryStore()
	const engine = createEngine(store, createResolver(createNode()))
	const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
	if (!admission.ok) throw new Error('Expected admission')
	const fault = new Error('Fixture work rejected before stage')
	const stage = deferred()
	const clearedIntervals = vi.spyOn(globalThis, 'clearInterval')
	const operation = observe(
		enterClaimedWork(engine.fixtureStore, engine.fixtureHeartbeat, () => Promise.reject(fault)),
	)
	try {
		await expect(waitForStage(stage.promise, operation)).rejects.toBe(fault)
		expect(await operation).toEqual({ status: 'rejected', error: fault })
		expect(clearedIntervals).toHaveBeenCalledTimes(1)
		const snapshot = await store.getCallWithRounds(admission.value.id)
		expect(snapshot?.rounds[0]?.claimed?.token).toEqual(expect.any(String))
		expect(snapshot?.call.prepared).toBeUndefined()
	} finally {
		try {
			await operation
		} finally {
			clearedIntervals.mockRestore()
		}
	}
})

it('forwards a failed acquisition Result when the real claim Date fails before its stage signal', async () => {
	const originalNow = Date.now
	const store = new InMemoryStore()
	const engine = createEngine(store, createResolver(createNode()))
	const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
	if (!admission.ok) throw new Error('Expected admission')
	const before = await store.getCallWithRounds(admission.value.id)
	const staged = deferred()
	const originalClaim = store.saveRoundClaimed
	const originalTx = store.tx
	const fault = new Error('Claim Date failed before stage')
	let backendError: unknown
	store.saveRoundClaimed = async (...args) => {
		Date.now = () => {
			throw fault
		}
		const claimed = await originalClaim(...args)
		staged.resolve()
		return claimed
	}
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		try {
			return await originalTx(callback)
		} catch (error) {
			backendError = error
			throw error
		}
	}
	const operation = observe(acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat))
	try {
		await expect(waitForStage(staged.promise, operation)).rejects.toMatchObject({
			cause: { ok: false, error: { type: 'storage' } },
		})
		expect(await operation).toEqual({ status: 'fulfilled', value: { ok: false, error: { type: 'storage' } } })
		expect(backendError).toBe(fault)
	} finally {
		const result = await operation
		try {
			if (result.status === 'fulfilled' && result.value.ok && result.value.value.status === 'acquired')
				await result.value.value.scope.close()
		} finally {
			Date.now = originalNow
			store.saveRoundClaimed = originalClaim
			store.tx = originalTx
		}
	}
	expect(await store.getCallWithRounds(admission.value.id)).toEqual(before)
	expect(await store.getQueuedRound()).toEqual({ callId: admission.value.id, order: 0 })
})

it('returns resolution failure without creating a Call and rolls back a real precommit Date failure', async () => {
	const node = createNode()
	const store = new InMemoryStore()
	const resolver = createResolver(node)
	const engine = createEngine(store, resolver)
	const missing = await engine.admit({
		node: { source: 'missing', package: 'pkg', node: 'entry' },
	})
	expect(missing).toMatchObject({
		ok: false,
		error: { type: 'resolution', cause: { code: 'not-found', target: 'source' } },
	})
	expect(await store.getQueuedRound()).toBeNull()

	const originalNow = Date.now
	const originalCreateCall = store.createCall
	const originalTx = store.tx
	const staged = deferred<string>()
	const fault = new Error('Admission Date failed before stage')
	let backendError: unknown
	store.createCall = async (data) => {
		Date.now = () => {
			throw fault
		}
		const id = await originalCreateCall(data)
		staged.resolve(id)
		return id
	}
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		try {
			return await originalTx(callback)
		} catch (error) {
			backendError = error
			throw error
		}
	}
	const admission = observe(
		engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'rollback' }),
	)
	try {
		await expect(waitForStage(staged.promise, admission)).rejects.toMatchObject({
			cause: { ok: false, error: { type: 'storage' } },
		})
		expect(await admission).toEqual({ status: 'fulfilled', value: { ok: false, error: { type: 'storage' } } })
		expect(backendError).toBe(fault)
	} finally {
		try {
			await admission
		} finally {
			Date.now = originalNow
			store.createCall = originalCreateCall
			store.tx = originalTx
		}
	}
	expect(await store.getQueuedRound()).toBeNull()
	const committed = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'after' })
	if (!committed.ok) throw new Error('Expected released Store guard')
	expect((await store.getCallWithRounds(committed.value.id))?.rounds).toHaveLength(1)
})

it('retains committed admission success after publish rejection without re-admission', async () => {
	const store = new InMemoryStore()
	let publications = 0
	const result = await createEngine(store, createResolver(createNode()), () => {
		publications += 1
		return Promise.reject(new Error('payload-free hint failed'))
	}).admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'once' })

	expect(result.ok).toBe(true)
	expect(publications).toBe(1)
	if (!result.ok) throw new Error('Expected committed admission result')
	expect((await store.getCallWithRounds(result.value.id))?.call.admitted.input).toBe('once')
	expect(await store.getQueuedRound()).toEqual({ callId: result.value.id, order: 0 })
})

it('runs only a committed acquisition winner through the claim work-entry gate on one Engine and across two', async () => {
	for (const sameInstance of [true, false]) {
		const store = new InMemoryStore()
		let preparedCount = 0
		let authoredEffects = 0
		const node = Node.from({
			input: s.string(),
			output: s.string(),
			run: (context) => {
				authoredEffects += 1
				return { status: 'success', value: context.getInput() }
			},
		})
		const resolver = createResolver(node)
		const engineA = createEngine(store, resolver)
		const engineB = sameInstance ? engineA : createEngine(store, resolver)
		const admitted = await engineA.admit({
			node: { source: 'catalog', package: 'pkg', node: 'entry' },
			input: 'one',
		})
		if (!admitted.ok) throw new Error('Expected admission')
		let winnerEntries = 0
		let loserEntries = 0
		const workA = enterClaimedWork(engineA.fixtureStore, engineA.fixtureHeartbeat, async () => {
			winnerEntries += 1
			const prepared = node.prepare({ getInput: () => 'one' })
			preparedCount += 1
			if (prepared.status !== 'success') throw new Error('Expected valid real Node preparation')
			const outcome = await node.execute({
				getInput: () => prepared.input,
				getTurn: () => ({ type: 'start' }),
				getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
			})
			if (outcome.status !== 'success') throw new Error('Expected one-step real Node success')
			return outcome.value
		})
		const workB = enterClaimedWork(engineB.fixtureStore, engineB.fixtureHeartbeat, () => {
			loserEntries += 1
			return Promise.resolve('loser')
		})
		const outcomes = await Promise.all([workA, workB])
		if (outcomes.some((outcome) => !outcome.ok)) throw new Error('Expected work entry results')
		expect(winnerEntries).toBe(1)
		expect(loserEntries).toBe(0)
		expect(preparedCount).toBe(1)
		expect(authoredEffects).toBe(1)
		expect(outcomes.filter((outcome) => outcome.ok && outcome.value.status === 'entered')).toHaveLength(1)
		expect(outcomes.filter((outcome) => outcome.ok && outcome.value.status === 'empty')).toHaveLength(1)
		const snapshot = await store.getCallWithRounds(admitted.value.id)
		expect(snapshot?.rounds[0]?.queued.at).toEqual(snapshot?.call.admitted.at)
		expect(snapshot?.rounds[0]?.claimed?.heartbeat.at).toBeInstanceOf(Date)
		expect(snapshot?.rounds[0]?.claimed?.token).toEqual(expect.any(String))
		expect(snapshot?.rounds[0]?.settled).toBeUndefined()
	}
})

it('does not enter work from tentative true until acquisition transaction commits', async () => {
	const store = new InMemoryStore()
	const node = createNode()
	const resolver = createResolver(node)
	const engineA = createEngine(store, resolver)
	const engineB = createEngine(store, resolver)
	const admitted = await engineA.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'held' })
	if (!admitted.ok) throw new Error('Expected admission')
	const staged = deferred()
	const release = deferred()
	const originalTx = store.tx
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> =>
		originalTx(async () => {
			const value = await callback()
			const snapshot = await store.getCallWithRounds(admitted.value.id)
			if (snapshot?.rounds[0]?.claimed) {
				staged.resolve()
				await release.promise
			}
			return value
		})
	let entered = 0
	const pending: Array<Promise<unknown>> = []
	try {
		const firstWork = enterClaimedWork(engineA.fixtureStore, engineA.fixtureHeartbeat, async () => {
			entered += 1
			const prepared = node.prepare({ getInput: () => 'held' })
			if (prepared.status !== 'success') throw new Error('Expected real preparation')
			const outcome = await node.execute({
				getInput: () => prepared.input,
				getTurn: () => ({ type: 'start' }),
				getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
			})
			if (outcome.status !== 'success') throw new Error('Expected one-step real Node success')
		})
		pending.push(firstWork)
		await waitForStage(staged.promise, observe(firstWork))
		expect(entered).toBe(0)
		const contender = enterClaimedWork(engineB.fixtureStore, engineB.fixtureHeartbeat, () =>
			Promise.resolve(++entered),
		)
		pending.push(contender)
		await yieldTurn()
		expect(entered).toBe(0)
		release.resolve()
		const [firstResult, contenderResult] = await Promise.all([firstWork, contender])
		expect(firstResult).toMatchObject({ ok: true, value: { status: 'entered' } })
		expect(contenderResult).toEqual({ ok: true, value: { status: 'empty' } })
		expect(entered).toBe(1)
		const snapshot = await store.getCallWithRounds(admitted.value.id)
		if (!snapshot) throw new Error('Expected committed Call history')
		expect(snapshot.rounds[0]?.queued.at).toEqual(snapshot.call.admitted.at)
		expect(snapshot.rounds[0]?.claimed?.heartbeat.at).toBeInstanceOf(Date)
		expect(snapshot.rounds[0]?.settled).toBeUndefined()
	} finally {
		release.resolve()
		try {
			await Promise.allSettled(pending)
		} finally {
			store.tx = originalTx
		}
	}
})

it('serializes queued renewal and checkpoint, then closes before a pending renewal and drains', async () => {
	const store = new InMemoryStore()
	const originalTx = store.tx
	const node = createNode()
	const engine = createEngine(store, createResolver(node))
	const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
	if (!admission.ok) throw new Error('Expected admission')
	const acquired = await acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat)
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected committed claim')
	const { scope, token, call, roundOrder } = acquired.value
	const clearedIntervals = vi.spyOn(globalThis, 'clearInterval')
	const releaseCheckpoint = deferred()
	const releaseSettlement = deferred()
	const pending: Array<Promise<unknown>> = []
	let entries = 0
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		entries += 1
		return originalTx(callback)
	}
	try {
		const operationEntered = deferred()
		const checkpoint = scope.transaction(async () => {
			await store.saveCallPrepared(call.id, roundOrder, token, { input: 'x' })
			operationEntered.resolve()
			await releaseCheckpoint.promise
		})
		pending.push(checkpoint)
		await waitForStage(operationEntered.promise, observe(checkpoint))
		const queuedHeartbeat = scope.heartbeat()
		pending.push(queuedHeartbeat)
		releaseCheckpoint.resolve()
		expect((await checkpoint).ok).toBe(true)
		expect((await queuedHeartbeat).ok).toBe(true)
		expect(entries).toBe(2)
		const before = await store.getCallWithRounds(call.id)
		const prepared = node.prepare({ getInput: () => 'x' })
		if (prepared.status !== 'success') throw new Error('Expected real preparation')
		const raw = await node.execute({
			getInput: () => prepared.input,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		})
		const terminal = node.settle({ getOutput: () => raw })
		const settlementEntered = deferred()
		const settlement = scope.transaction(async () => {
			await store.saveRoundExecuted(call.id, roundOrder, token, raw)
			await store.saveRoundSettled(call.id, roundOrder, token, terminal)
			await store.saveCallSettled(call.id, roundOrder, token, terminal)
			settlementEntered.resolve()
			await releaseSettlement.promise
		}, true)
		pending.push(settlement)
		await waitForStage(settlementEntered.promise, observe(settlement))
		const pendingRenewal = scope.heartbeat()
		pending.push(pendingRenewal)
		await yieldTurn()
		expect(entries).toBe(3)
		releaseSettlement.resolve()
		expect((await settlement).ok).toBe(true)
		expect(clearedIntervals).toHaveBeenCalledTimes(1)
		expect(await pendingRenewal).toEqual({ ok: false, error: { type: 'claim-lost' } })
		expect(entries).toBe(3)
		const snapshot = await store.getCallWithRounds(call.id)
		expect(snapshot?.rounds[0]).toMatchObject({ executed: { outcome: raw }, settled: { outcome: terminal } })
		expect(snapshot?.call.settled?.outcome).toEqual(terminal)
		expect(snapshot?.rounds[0]?.claimed).toEqual(before?.rounds[0]?.claimed)
		expect(await scope.close()).toBeUndefined()
		expect(await scope.heartbeat()).toEqual({ ok: false, error: { type: 'claim-lost' } })
		expect(entries).toBe(3)
		expect(await store.getCallWithRounds(call.id)).toEqual(snapshot)
	} finally {
		releaseCheckpoint.resolve()
		releaseSettlement.resolve()
		try {
			await scope.close()
			await Promise.allSettled(pending)
		} finally {
			store.tx = originalTx
			clearedIntervals.mockRestore()
		}
	}
})

it('keeps Source resolution outside the claim queue while heartbeat renews through Store', async () => {
	const store = new InMemoryStore()
	const node = createNode()
	const engine = createEngine(store, createResolver(node))
	const admitted = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
	if (!admitted.ok) throw new Error('Expected admission')
	const busy = deferred()
	const releaseBusy = deferred()
	const originalNow = Date.now
	let now = 1_000
	Date.now = () => now
	let acquiredScope: ClaimScopePort | undefined
	const pending: Array<Promise<unknown>> = []
	try {
		const acquired = await acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat)
		if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected committed claim')
		acquiredScope = acquired.value.scope
		const selectedResolver = new NodeResolver({
			sources: {
				catalog: new (class extends FixtureSource {
					override async getNode(): Promise<
						SourceResult<ReturnType<typeof Node.from>, 'package' | 'version' | 'node'>
					> {
						const independent = await store.tx(() => store.getCall(admitted.value.id))
						expect(independent?.id).toBe(admitted.value.id)
						busy.resolve()
						await releaseBusy.promise
						return { status: 'success', value: node }
					}
				})(node),
			},
		})
		const resolution = selectedResolver.resolve({ source: 'catalog', package: 'pkg', node: 'entry' })
		const execution = node.execute({
			getInput: () => 'x',
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		})
		pending.push(resolution, execution)
		await waitForStage(busy.promise, observe(resolution))
		const before = await store.getCallWithRounds(admitted.value.id)
		now = 1_001
		const renewal = await acquiredScope.heartbeat()
		if (!renewal.ok) throw new Error('Expected active heartbeat renewal')
		const after = await store.getCallWithRounds(admitted.value.id)
		expect(after?.rounds[0]?.claimed?.token).toBe(before?.rounds[0]?.claimed?.token)
		expect(after?.rounds[0]?.claimed?.at).toEqual(before?.rounds[0]?.claimed?.at)
		expect(after?.rounds[0]?.claimed?.heartbeat.at.getTime()).toBeGreaterThan(
			before?.rounds[0]?.claimed?.heartbeat.at.getTime() ?? 0,
		)
		expect(after?.rounds[0]?.queued.at).toEqual(before?.rounds[0]?.queued.at)
		releaseBusy.resolve()
		const [resolved, outcome] = await Promise.all([resolution, execution])
		expect(resolved.status).toBe('success')
		expect(outcome.status).toBe('success')
	} finally {
		releaseBusy.resolve()
		try {
			if (acquiredScope) await acquiredScope.close()
			await Promise.allSettled(pending)
		} finally {
			Date.now = originalNow
		}
	}
})

it.each(['checkpoint', 'heartbeat'] as const)(
	'serializes full checkpoint and renewal slots before Store guard entry while Node work yields (%s)',
	async (first) => {
		const originalNow = Date.now
		let now = 1_000
		const store = new InMemoryStore()
		const originalTx = store.tx
		const releaseSlot = deferred()
		const releaseWork = deferred()
		const pending: Array<Promise<unknown>> = []
		let scope: ClaimScopePort | undefined
		Date.now = () => now
		try {
			const authoredStarted = deferred()
			let authoredEffects = 0
			const node = Node.from({
				input: s.string(),
				output: s.string(),
				run: async () => {
					authoredEffects += 1
					authoredStarted.resolve()
					await releaseWork.promise
					return { status: 'success', value: 'ok' }
				},
			})
			const engine = createEngine(store, createResolver(node))
			const admission = await engine.admit({
				node: { source: 'catalog', package: 'pkg', node: 'entry' },
				input: 'x',
			})
			if (!admission.ok) throw new Error('Expected admission')
			const acquired = await acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat)
			if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected committed claim')
			scope = acquired.value.scope
			const { call, roundOrder, token } = acquired.value
			const before = await store.getCallWithRounds(call.id)
			const prepared = node.prepare({ getInput: () => 'x' })
			if (prepared.status !== 'success') throw new Error('Expected real Node preparation')
			const work = node.execute({
				getInput: () => prepared.input,
				getTurn: () => ({ type: 'start' }),
				getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
			})
			pending.push(work)
			await waitForStage(authoredStarted.promise, observe(work))
			const staged = deferred()
			let entries = 0
			let active = 0
			let maximumActive = 0
			store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
				const entry = ++entries
				active += 1
				maximumActive = Math.max(maximumActive, active)
				try {
					return await originalTx(async () => {
						const value = await callback()
						if (entry === 1) {
							staged.resolve()
							await releaseSlot.promise
						}
						return value
					})
				} finally {
					active -= 1
				}
			}
			const checkpoint = () =>
				scope!.transaction(() => store.saveCallPrepared(call.id, roundOrder, token, { input: prepared.input }))
			const initial = first === 'checkpoint' ? checkpoint() : scope.heartbeat()
			pending.push(initial)
			await waitForStage(staged.promise, observe(initial))
			const second = first === 'checkpoint' ? scope.heartbeat() : checkpoint()
			pending.push(second)
			await yieldTurn()
			expect(entries).toBe(1)
			expect(active).toBe(1)
			expect(authoredEffects).toBe(1)
			now = 2_000
			releaseSlot.resolve()
			expect((await initial).ok).toBe(true)
			expect((await second).ok).toBe(true)
			expect(entries).toBe(2)
			expect(maximumActive).toBe(1)
			expect(active).toBe(0)
			const snapshot = await store.getCallWithRounds(call.id)
			expect(snapshot?.call.prepared?.input).toBe(prepared.input)
			expect(snapshot?.rounds[0]?.queued).toEqual(before?.rounds[0]?.queued)
			expect(snapshot?.rounds[0]?.claimed?.token).toBe(token)
			expect(snapshot?.rounds[0]?.claimed?.at).toEqual(before?.rounds[0]?.claimed?.at)
			expect(snapshot?.rounds[0]?.claimed?.heartbeat.at).toEqual(new Date(first === 'checkpoint' ? 2_000 : 1_000))
			releaseWork.resolve()
			expect((await work).status).toBe('success')
		} finally {
			releaseSlot.resolve()
			releaseWork.resolve()
			try {
				if (scope) await scope.close()
				await Promise.allSettled(pending)
			} finally {
				store.tx = originalTx
				Date.now = originalNow
			}
		}
	},
)

it('allows a distinct committed scope to enter Store while another scope holds its local slot', async () => {
	const store = new InMemoryStore()
	const originalTx = store.tx
	const release = deferred()
	const scopes: ClaimScopePort[] = []
	const pending: Array<Promise<unknown>> = []
	try {
		const engineA = createEngine(store, createResolver(createNode()))
		const engineB = createEngine(store, createResolver(createNode()))
		for (const engine of [engineA, engineB]) {
			const admitted = await engine.admit({
				node: { source: 'catalog', package: 'pkg', node: 'entry' },
				input: 'x',
			})
			if (!admitted.ok) throw new Error('Expected admission')
		}
		const a = await acquireOldest(engineA.fixtureStore, engineA.fixtureHeartbeat)
		if (!a.ok || a.value.status !== 'acquired') throw new Error('Expected first committed scope')
		scopes.push(a.value.scope)
		const b = await acquireOldest(engineB.fixtureStore, engineB.fixtureHeartbeat)
		if (!b.ok || b.value.status !== 'acquired') throw new Error('Expected second committed scope')
		scopes.push(b.value.scope)
		expect(a.value.call.id).not.toBe(b.value.call.id)
		expect(a.value.token).not.toBe(b.value.token)
		const beforeA = await store.getCallWithRounds(a.value.call.id)
		const beforeB = await store.getCallWithRounds(b.value.call.id)
		const staged = deferred()
		const independentEntered = deferred()
		let entries = 0
		let backendEntries = 0
		store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
			entries += 1
			if (entries === 2) independentEntered.resolve()
			return originalTx(async () => {
				backendEntries += 1
				return callback()
			})
		}
		const firstClaim = a.value
		const checkpoint = firstClaim.scope.transaction(async () => {
			await store.saveCallPrepared(firstClaim.call.id, firstClaim.roundOrder, firstClaim.token, { input: 'x' })
			staged.resolve()
			await release.promise
		})
		pending.push(checkpoint)
		await waitForStage(staged.promise, observe(checkpoint))
		const independent = b.value.scope.heartbeat()
		const sameClaim = a.value.scope.heartbeat()
		pending.push(independent, sameClaim)
		await waitForStage(independentEntered.promise, observe(independent))
		await yieldTurn()
		expect(entries).toBe(2)
		expect(backendEntries).toBe(1)
		release.resolve()
		expect((await checkpoint).ok).toBe(true)
		expect((await independent).ok).toBe(true)
		expect((await sameClaim).ok).toBe(true)
		expect(entries).toBe(3)
		expect(backendEntries).toBe(3)
		const afterA = await store.getCallWithRounds(a.value.call.id)
		const afterB = await store.getCallWithRounds(b.value.call.id)
		expect(afterA?.call.prepared?.input).toBe('x')
		expect(afterB?.call.prepared).toBeUndefined()
		expect(afterA?.rounds[0]?.queued).toEqual(beforeA?.rounds[0]?.queued)
		expect(afterB?.rounds[0]?.queued).toEqual(beforeB?.rounds[0]?.queued)
		expect(afterA?.rounds[0]?.claimed?.token).toBe(a.value.token)
		expect(afterB?.rounds[0]?.claimed?.token).toBe(b.value.token)
	} finally {
		release.resolve()
		try {
			await Promise.all(scopes.map((scope) => scope.close()))
			await Promise.allSettled(pending)
		} finally {
			store.tx = originalTx
		}
	}
})

it('advances two independently committed claim scopes while both authored Nodes yield', async () => {
	const originalNow = Date.now
	let now = 1_000
	Date.now = () => now
	const releases: Array<ReturnType<typeof deferred<boolean>>> = [deferred<boolean>(), deferred<boolean>()]
	const store = new InMemoryStore()
	const originalHeartbeat = store.saveRoundHeartbeat
	const scopes: ClaimScopePort[] = []
	const pending: Array<Promise<unknown>> = []
	try {
		const started: Array<ReturnType<typeof deferred<boolean>>> = [deferred<boolean>(), deferred<boolean>()]
		const nodes = [0, 1].map((index) =>
			Node.from({
				input: s.string(),
				output: s.string(),
				run: async () => {
					started[index]?.resolve(true)
					await releases[index]?.promise
					return { status: 'success', value: `out-${index}` }
				},
			}),
		)
		const engines = nodes.map((node) =>
			createEngine(store, createResolver(node), undefined, { intervalMs: 1, timeoutMs: 60_000 }),
		)
		const admissions = await Promise.all(
			engines.map((engine) =>
				engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: '  input  ' }),
			),
		)
		for (const admission of admissions) if (!admission.ok) throw new Error('Expected admissions')
		const renewed = [deferred<Observed<void>>(), deferred<Observed<void>>()]
		const observedScopes = new Set<string>()
		const renewals = [0, 0]
		store.saveRoundHeartbeat = async (...args) => {
			observedScopes.add(args[0])
			const index = admissions.findIndex((admission) => admission.ok && admission.value.id === args[0])
			if (index >= 0) now += 1
			const result = await observe(originalHeartbeat(...args))
			if (index >= 0) {
				const signal = renewed[index]
				if (signal) {
					renewals[index] = (renewals[index] ?? 0) + 1
					signal.resolve(result)
				}
			}
			if (result.status === 'rejected') throw result.error
			return result.value
		}
		const attemptEngines = engines.map((engine, index) => {
			const node = nodes[index]
			if (!node) throw new Error('Missing fixture Node')
			return enterClaimedWork(engine.fixtureStore, engine.fixtureHeartbeat, async ({ scope }) => {
				scopes.push(scope)
				const prepared = node.prepare({ getInput: () => 'input' })
				if (prepared.status !== 'success') throw new Error('Expected real preparation')
				return node.execute({
					getInput: () => prepared.input,
					getTurn: () => ({ type: 'start' }),
					getChildOutcome: () =>
						Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
				})
			})
		})
		pending.push(...attemptEngines)
		const attempts = observeFirstCompletion(attemptEngines)
		await waitForStage(Promise.all(started.map((signal) => signal.promise)), attempts)
		expect(await waitForStage(Promise.all(renewed.map((signal) => signal.promise)), attempts)).toEqual([
			{ status: 'fulfilled', value: undefined },
			{ status: 'fulfilled', value: undefined },
		])
		expect(renewals).toEqual([1, 1])
		const expectedCallIds = admissions.flatMap((admission) => (admission.ok ? [admission.value.id] : []))
		expect([...observedScopes].sort()).toEqual(expectedCallIds.sort())
		const snapshots = await Promise.all(
			admissions.map(async (admission) =>
				admission.ok ? await store.getCallWithRounds(admission.value.id) : null,
			),
		)
		const timestamps = snapshots.map((snapshot) => snapshot?.rounds[0]?.claimed?.heartbeat.at.getTime() ?? 0)
		expect(timestamps.every((timestamp) => timestamp > 1_000)).toBe(true)
		expect(new Set(timestamps).size).toBe(2)
		for (const snapshot of snapshots) {
			expect(snapshot?.rounds[0]?.queued.at).toEqual(snapshot?.call.admitted.at)
		}
		for (const release of releases) release?.resolve(true)
		expect((await Promise.all(attemptEngines)).every((result) => result.ok)).toBe(true)
	} finally {
		for (const release of releases) release?.resolve(true)
		try {
			await Promise.allSettled(pending)
			await Promise.all(scopes.map((scope) => scope.close()))
		} finally {
			store.saveRoundHeartbeat = originalHeartbeat
			Date.now = originalNow
		}
	}
})

it('forwards either two-scope pre-signal acquisition failure and drains the held authored sibling', async () => {
	for (const failedClaim of [1, 2]) {
		const originalNow = Date.now
		const store = new InMemoryStore()
		const originalClaim = store.saveRoundClaimed
		const originalTx = store.tx
		const releases = [deferred(), deferred()]
		const started = [deferred(), deferred()]
		const scopes: ClaimScopePort[] = []
		const pending: Array<Promise<unknown>> = []
		const effects = [0, 0]
		const completed = [0, 0]
		const backendErrors: unknown[] = []
		const rejections: unknown[] = []
		const onRejection = (error: unknown) => rejections.push(error)
		const scheduledIntervals = vi.spyOn(globalThis, 'setInterval')
		const clearedIntervals = vi.spyOn(globalThis, 'clearInterval')
		const fault = new Error(`Claim ${failedClaim} Date failed before stage`)
		let claimCalls = 0
		let activeTransactions = 0
		let failDate = false
		let faultTriggered = false
		process.on('unhandledRejection', onRejection)
		try {
			const nodes = [0, 1].map((index) =>
				Node.from({
					input: s.string(),
					output: s.string(),
					run: async () => {
						effects[index] = (effects[index] ?? 0) + 1
						started[index]?.resolve()
						await releases[index]?.promise
						completed[index] = (completed[index] ?? 0) + 1
						return { status: 'success', value: `out-${index}` }
					},
				}),
			)
			const engines = nodes.map((node) =>
				createEngine(store, createResolver(node), undefined, { intervalMs: 1, timeoutMs: 60_000 }),
			)
			const admissions = await Promise.all(
				engines.map((engine) =>
					engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: '  input  ' }),
				),
			)
			for (const admission of admissions) if (!admission.ok) throw new Error('Expected admissions')
			Date.now = () => {
				if (failDate) {
					failDate = false
					faultTriggered = true
					throw fault
				}
				return originalNow()
			}
			store.saveRoundClaimed = async (...args) => {
				claimCalls += 1
				if (claimCalls === failedClaim) failDate = true
				return originalClaim(...args)
			}
			store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
				activeTransactions += 1
				try {
					return await originalTx(callback)
				} catch (error) {
					backendErrors.push(error)
					throw error
				} finally {
					activeTransactions -= 1
				}
			}
			const attempts = engines.map((engine, index) => {
				const node = nodes[index]
				if (!node) throw new Error('Missing fixture Node')
				return enterClaimedWork(engine.fixtureStore, engine.fixtureHeartbeat, async ({ scope }) => {
					scopes.push(scope)
					const prepared = node.prepare({ getInput: () => 'input' })
					if (prepared.status !== 'success') throw new Error('Expected real preparation')
					return node.execute({
						getInput: () => prepared.input,
						getTurn: () => ({ type: 'start' }),
						getChildOutcome: () =>
							Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
					})
				})
			})
			pending.push(...attempts)
			const operation = observeFirstCompletion(attempts)
			const callback = observe(waitForStage(Promise.all(started.map((signal) => signal.promise)), operation))
			const siblingIndex = failedClaim === 1 ? 1 : 0
			const siblingStarted = started[siblingIndex]
			const siblingAttempt = attempts[siblingIndex]
			if (!siblingStarted || !siblingAttempt) throw new Error('Missing sibling attempt')
			await waitForStage(siblingStarted.promise, observe(siblingAttempt))
			expect(effects).toEqual(failedClaim === 1 ? [0, 1] : [1, 0])
			expect(completed).toEqual([0, 0])
			expect(await callback).toMatchObject({
				status: 'rejected',
				error: {
					message: 'Operation completed before stage',
					cause: { ok: false, error: { type: 'storage' } },
				},
			})
			expect(await operation).toEqual({ status: 'fulfilled', value: { ok: false, error: { type: 'storage' } } })
			expect(faultTriggered).toBe(true)
			expect(backendErrors).toEqual([fault])
			expect(backendErrors[0]).toBe(fault)
		} finally {
			for (const release of releases) release.resolve()
			try {
				const drained = await Promise.allSettled(pending)
				await Promise.all(scopes.map((scope) => scope.close()))
				await yieldTurn()
				expect(drained).toEqual(
					[0, 1].map((index) => ({
						status: 'fulfilled',
						value:
							index === failedClaim - 1
								? { ok: false, error: { type: 'storage' } }
								: {
										ok: true,
										value: {
											status: 'entered',
											value: { status: 'success', value: `out-${index}` },
										},
									},
					})),
				)
				expect(completed).toEqual(effects)
				expect(activeTransactions).toBe(0)
				expect(scopes).toHaveLength(1)
				expect(await Promise.all(scopes.map((scope) => scope.heartbeat()))).toEqual([
					{ ok: false, error: { type: 'claim-lost' } },
				])
				expect(scheduledIntervals).toHaveBeenCalledTimes(1)
				expect(clearedIntervals).toHaveBeenCalledTimes(1)
				expect(clearedIntervals.mock.calls[0]?.[0]).toBe(scheduledIntervals.mock.results[0]?.value)
				expect(rejections).toEqual([])
			} finally {
				Date.now = originalNow
				store.saveRoundClaimed = originalClaim
				store.tx = originalTx
				process.off('unhandledRejection', onRejection)
				scheduledIntervals.mockRestore()
				clearedIntervals.mockRestore()
			}
		}
	}
})

it('renews a real claim while fixture-owned Node work yields outside the local queue', async () => {
	const originalNow = Date.now
	let now = 1_000
	const store = new InMemoryStore()
	const originalHeartbeat = store.saveRoundHeartbeat
	const releaseAuthored = deferred()
	const pending: Array<Promise<unknown>> = []
	let scope: ClaimScopePort | undefined
	let authoredYielded = false
	Date.now = () => now
	try {
		let runInvocations = 0
		const node = Node.from({
			input: s.string(),
			output: s.string(),
			run: async () => {
				runInvocations += 1
				authoredYielded = true
				await releaseAuthored.promise
				return { status: 'success', value: 'ok' }
			},
		})
		const engine = createEngine(store, createResolver(node), undefined, { intervalMs: 1, timeoutMs: 60_000 })
		const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
		if (!admission.ok) throw new Error('Expected admission')
		let renewalCallCount = 0
		const renewedDuringYield = deferred<Observed<void>>()
		store.saveRoundHeartbeat = async (...args) => {
			if (authoredYielded) now += 1
			const result = await observe(originalHeartbeat(...args))
			if (authoredYielded) {
				renewalCallCount += 1
				renewedDuringYield.resolve(result)
			}
			if (result.status === 'rejected') throw result.error
			return result.value
		}
		const entered = deferred()
		const work = enterClaimedWork(engine.fixtureStore, engine.fixtureHeartbeat, async (claim) => {
			scope = claim.scope
			const prepared = node.prepare({ getInput: () => 'x' })
			if (prepared.status !== 'success') throw new Error('Expected real Node preparation')
			entered.resolve()
			return node.execute({
				getInput: () => prepared.input,
				getTurn: () => ({ type: 'start' }),
				getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
			})
		})
		pending.push(work)
		const operation = observe(work)
		await waitForStage(entered.promise, operation)
		expect(await waitForStage(renewedDuringYield.promise, operation)).toEqual({
			status: 'fulfilled',
			value: undefined,
		})
		expect(authoredYielded).toBe(true)
		expect(runInvocations).toBe(1)
		expect(renewalCallCount).toBeGreaterThan(0)
		const snapshot = await store.getCallWithRounds(admission.value.id)
		expect(snapshot?.rounds[0]?.claimed?.heartbeat.at.getTime()).toBeGreaterThan(1_000)
		expect(snapshot?.rounds[0]?.queued.at).toEqual(snapshot?.call.admitted.at)
		releaseAuthored.resolve()
		const workResult = await work
		if (!workResult.ok) throw new Error('Expected entered work')
		expect(workResult.value.status).toBe('entered')
	} finally {
		releaseAuthored.resolve()
		try {
			if (scope) await scope.close()
			await Promise.allSettled(pending)
		} finally {
			store.saveRoundHeartbeat = originalHeartbeat
			Date.now = originalNow
		}
	}
})

it('keeps a claim Date fault active through release and drains the failed acquisition', async () => {
	const originalNow = Date.now
	const store = new InMemoryStore()
	const engine = createEngine(store, createResolver(createNode()))
	const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
	if (!admission.ok) throw new Error('Expected admission')
	const before = await store.getCallWithRounds(admission.value.id)
	const staged = deferred()
	const release = deferred()
	const originalClaim = store.saveRoundClaimed
	const fault = new Error('Held claim Date failed')
	let saved: boolean | undefined
	store.saveRoundClaimed = async (...args) => {
		staged.resolve()
		await release.promise
		const claimed = await originalClaim(...args)
		saved = claimed
		return claimed
	}
	const operation = observe(acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat))
	try {
		await waitForStage(staged.promise, operation)
		Date.now = () => {
			throw fault
		}
		release.resolve()
		expect(await operation).toEqual({ status: 'fulfilled', value: { ok: false, error: { type: 'storage' } } })
		expect(saved).toBeUndefined()
	} finally {
		release.resolve()
		const result = await operation
		try {
			if (result.status === 'fulfilled' && result.value.ok && result.value.value.status === 'acquired')
				await result.value.value.scope.close()
		} finally {
			Date.now = originalNow
			store.saveRoundClaimed = originalClaim
		}
	}
	expect(await store.getCallWithRounds(admission.value.id)).toEqual(before)
	const retry = await acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat)
	if (!retry.ok || retry.value.status !== 'acquired') throw new Error('Expected released Store guard')
	try {
		expect((await store.getCallWithRounds(admission.value.id))?.rounds[0]?.claimed?.token).toBe(retry.value.token)
	} finally {
		await retry.value.scope.close()
	}
})

it('maps protected expiry to claim-lost, rolls back staged writes, and stops further writes', async () => {
	const originalNow = Date.now
	let now = 1_000
	const store = new InMemoryStore()
	const originalTx = store.tx
	const release = deferred()
	const pending: Array<Promise<unknown>> = []
	let scope: ClaimScopePort | undefined
	Date.now = () => now
	try {
		const engine = createEngine(store, createResolver(createNode()))
		const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
		if (!admission.ok) throw new Error('Expected admission')
		const acquired = await acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat)
		if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected claim')
		scope = acquired.value.scope
		const { call, roundOrder, token } = acquired.value
		const before = await store.getCallWithRounds(call.id)
		let entries = 0
		let refusal: unknown
		store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
			entries += 1
			try {
				return await originalTx(callback)
			} catch (error) {
				refusal = error
				throw error
			}
		}
		const staged = deferred()
		const write = scope.transaction(async () => {
			await store.saveCallPrepared(call.id, roundOrder, token, { input: 'x' })
			staged.resolve()
			await release.promise
		})
		pending.push(write)
		await waitForStage(staged.promise, observe(write))
		const pendingRenewal = scope.heartbeat()
		pending.push(pendingRenewal)
		await yieldTurn()
		expect(entries).toBe(1)
		now = 61_001
		release.resolve()
		expect(await write).toEqual({ ok: false, error: { type: 'claim-lost' } })
		expect(refusal).toMatchObject({
			name: 'ClaimAuthorityError',
			message: 'Store refused protected write: claim expired before transaction commit',
		})
		expect(await pendingRenewal).toEqual({ ok: false, error: { type: 'claim-lost' } })
		let laterWrite = false
		expect(await scope.transaction(() => Promise.resolve((laterWrite = true)))).toEqual({
			ok: false,
			error: { type: 'claim-lost' },
		})
		expect(laterWrite).toBe(false)
		expect(entries).toBe(1)
		expect(await store.getCallWithRounds(call.id)).toEqual(before)
		expect(await scope.close()).toEqual({ type: 'claim-lost' })
	} finally {
		release.resolve()
		try {
			if (scope) await scope.close()
			await Promise.allSettled(pending)
		} finally {
			store.tx = originalTx
			Date.now = originalNow
		}
	}
})

it('forwards a protected checkpoint Date failure before stage and drains without renewal rescue', async () => {
	const originalNow = Date.now
	const store = new InMemoryStore()
	const engine = createEngine(store, createResolver(createNode()))
	const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
	if (!admission.ok) throw new Error('Expected admission')
	const acquired = await acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat)
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real claim')
	const { scope, call, roundOrder, token } = acquired.value
	const before = await store.getCallWithRounds(call.id)
	const originalTx = store.tx
	const fault = new Error('Checkpoint Date failed before stage')
	const staged = deferred()
	let backendError: unknown
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		try {
			return await originalTx(callback)
		} catch (error) {
			backendError = error
			throw error
		}
	}
	const write = scope.transaction(async () => {
		Date.now = () => {
			throw fault
		}
		await store.saveCallPrepared(call.id, roundOrder, token, { input: 'x' })
		staged.resolve()
	})
	const renewal = scope.heartbeat()
	try {
		await expect(waitForStage(staged.promise, observe(write))).rejects.toMatchObject({
			cause: { ok: false, error: { type: 'storage' } },
		})
		expect(await write).toEqual({ ok: false, error: { type: 'storage' } })
		expect(backendError).toBe(fault)
		expect(await renewal).toEqual({ ok: false, error: { type: 'storage' } })
		expect(await store.getCallWithRounds(call.id)).toEqual(before)
	} finally {
		try {
			await scope.close()
			await Promise.allSettled([write, renewal])
		} finally {
			Date.now = originalNow
			store.tx = originalTx
		}
	}
})

it('maps a genuine transaction callback failure to storage and rolls back', async () => {
	const store = new InMemoryStore()
	const engine = createEngine(store, createResolver(createNode()))
	const admission = await engine.admit({ node: { source: 'catalog', package: 'pkg', node: 'entry' }, input: 'x' })
	if (!admission.ok) throw new Error('Expected admission')
	const acquired = await acquireOldest(engine.fixtureStore, engine.fixtureHeartbeat)
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected claim')
	const { scope, call, token } = acquired.value
	try {
		const failure = await scope.transaction(async () => {
			await store.saveCallPrepared(call.id, 0, token, { input: 'x' })
			throw new Error('backend transaction failed')
		})
		expect(failure).toEqual({ ok: false, error: { type: 'storage' } })
		expect((await store.getCallWithRounds(call.id))?.call.prepared).toBeUndefined()
		expect(await scope.close()).toEqual({ type: 'storage' })
	} finally {
		await scope.close()
	}
})

it('maps a genuine Store failure named ClaimAuthorityError to storage and rolls back its staged checkpoint', async () => {
	const store = new InMemoryStore()
	const callId = await store.tx(() => store.createCall({ node: { ...rootReference, version: 'v1' }, tree: [] }))
	const acquired = await acquireOldest(store, { intervalMs: 30_000, timeoutMs: 60_000 })
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real claim')
	const { scope, call, roundOrder, token } = acquired.value
	const before = await store.getCallWithRounds(callId)
	const failure = new Error('backend checkpoint failure')
	failure.name = 'ClaimAuthorityError'
	try {
		expect(
			await scope.transaction(async () => {
				await store.saveCallPrepared(call.id, roundOrder, token, { input: 'x' })
				throw failure
			}),
		).toEqual({ ok: false, error: { type: 'storage' } })
		expect(await store.getCallWithRounds(call.id)).toEqual(before)
		expect(await scope.heartbeat()).toEqual({ ok: false, error: { type: 'storage' } })
		expect(await scope.close()).toEqual({ type: 'storage' })
	} finally {
		await scope.close()
	}
})

it('maps ClaimAuthorityError subclasses to claim-lost', async () => {
	class SpecializedClaimAuthorityError extends ClaimAuthorityError {}
	const store = new InMemoryStore()
	await store.tx(() => store.createCall({ node: { ...rootReference, version: 'v1' }, tree: [] }))
	const acquired = await acquireOldest(store, { intervalMs: 30_000, timeoutMs: 60_000 })
	if (!acquired.ok || acquired.value.status !== 'acquired') throw new Error('Expected real claim')
	try {
		const refusal = new SpecializedClaimAuthorityError('specialized')
		const result = await acquired.value.scope.transaction(() => Promise.reject(refusal))
		expect(result).toEqual({ ok: false, error: { type: 'claim-lost' } })
		expect(await acquired.value.scope.close()).toEqual({ type: 'claim-lost' })
	} finally {
		await acquired.value.scope.close()
	}
})

it('executes the admitted pinned initial root through committed phases and reads back its terminal result', async () => {
	const effectLog: string[] = []
	const loadedVersions: string[] = []
	const missingChildResults: unknown[] = []
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async (context) => {
			effectLog.push(context.getInput())
			const missing = await context.getChildOutcome('missing')
			missingChildResults.push(missing)
			return { status: 'success', value: `raw:${context.getInput()}` }
		},
	})
	const store = new InMemoryStore()
	const engine = createEngine(
		store,
		createResolver(node, () => {
			loadedVersions.push('v1')
		}),
	)
	const admitted = await engine.admit({
		node: { source: 'catalog', package: 'pkg', node: 'entry' },
		input: '  input  ',
	})
	if (!admitted.ok) throw new Error('Expected committed admission')
	const before = await store.getCallWithRounds(admitted.value.id)
	if (!before) throw new Error('Expected committed Call and root Round')
	const entered = await enterClaimedWork(engine.fixtureStore, engine.fixtureHeartbeat, (claim) =>
		runInitialRoot(claim, executionDependencies(engine.fixtureStore, engine.fixtureResolver)),
	)
	expect(entered).toEqual({
		ok: true,
		value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
	})
	expect(effectLog).toEqual(['  input  '])
	expect(loadedVersions).toEqual(['v1'])
	expect(missingChildResults).toEqual([
		{
			ok: false,
			error: {
				type: 'not-found',
				target: { type: 'child', parent: admitted.value.id, key: 'missing' },
			},
		},
	])
	const after = await store.getCallWithRounds(admitted.value.id)
	if (!after || !('executed' in after.rounds[0]!)) throw new Error('Expected committed executed Round')
	expect(after.call.prepared).toMatchObject({ input: '  input  ' })
	expect(after.rounds[0].executed.outcome).toEqual({ status: 'success', value: 'raw:  input  ' })
	expect(after.rounds[0].settled?.outcome).toEqual({ status: 'success', value: 'raw:  input  ' })
	expect(after.call.settled?.outcome).toEqual(after.rounds[0].settled?.outcome)
	expect(after.rounds[0].queued).toEqual(before.rounds[0]?.queued)
	expect(after.rounds[0].claimed?.token).toEqual(expect.any(String))
	const heartbeat = after.rounds[0].claimed?.heartbeat
	expect(heartbeat?.at).toBeInstanceOf(Date)
	expect(heartbeat?.expires).toBeInstanceOf(Date)
	expect(after.call.admitted.node.version).toBe('v1')
	expect(await store.getChildCalls(admitted.value.id)).toEqual([])
})

it('terminally settles real prepare validation failure without later phase effects', async () => {
	let authoredEffects = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => {
			authoredEffects += 1
			return { status: 'success', value: 'unused' }
		},
	})
	const { store, engine, id } = await createAdmittedRoot(node, 42)
	const settle = vi.spyOn(node, 'settle')
	const before = await store.getCallWithRounds(id)
	const entered = await enterActualInitialRoot(store, engine.fixtureResolver, engine.fixtureHeartbeat)
	const expected = {
		status: 'failure',
		error: { code: 'validation', boundary: 'input', errors: [{ path: [], messages: ['Must be a string'] }] },
	}
	expect(entered).toMatchObject({
		ok: true,
		value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
	})
	expect(authoredEffects).toBe(0)
	expect(settle).not.toHaveBeenCalled()
	const after = await store.getCallWithRounds(id)
	expectTerminalPair(after, expected)
	expect(after?.call.prepared).toBeUndefined()
	expect(after?.rounds[0]).not.toHaveProperty('executed')
	expect(after?.call.admitted.input).toBe(42)
	expect(after?.rounds[0]?.claimed?.token).toEqual(expect.any(String))
	expect(after?.rounds[0]?.queued).toEqual(before?.rounds[0]?.queued)
})

it('settles an authored domain error through its real error Pipe and persists matching terminal records', async () => {
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		error: s.string(),
		run: () => ({ status: 'error', error: 'domain failure' }),
	})
	const { store, engine, id } = await createAdmittedRoot(node, 'input')
	const entered = await enterActualInitialRoot(store, engine.fixtureResolver, engine.fixtureHeartbeat)
	expect(entered).toMatchObject({
		ok: true,
		value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
	})
	const after = await store.getCallWithRounds(id)
	if (!after || !('executed' in after.rounds[0]!)) throw new Error('Expected committed executed Round')
	expect(after.call.prepared).toMatchObject({ input: 'input' })
	expect(after.rounds[0].executed.outcome).toEqual({ status: 'error', error: 'domain failure' })
	expectTerminalPair(after, { status: 'error', error: 'domain failure' })
})

it('settles an authored throw as a real Node execute failure after prepared and executed checkpoints', async () => {
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => {
			throw new Error('authored throw')
		},
	})
	const { store, engine, id } = await createAdmittedRoot(node, 'input')
	const entered = await enterActualInitialRoot(store, engine.fixtureResolver, engine.fixtureHeartbeat)
	expect(entered).toMatchObject({
		ok: true,
		value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
	})
	const after = await store.getCallWithRounds(id)
	if (!after || !('executed' in after.rounds[0]!)) throw new Error('Expected committed executed Round')
	expect(after.call.prepared).toMatchObject({ input: 'input' })
	expect(after.rounds[0].executed.outcome).toEqual({
		status: 'failure',
		error: { code: 'execution', phase: 'execute' },
	})
	expectTerminalPair(after, { status: 'failure', error: { code: 'execution', phase: 'execute' } })
})

it('settles output validation failure after preserving the raw authored outcome', async () => {
	const node = Node.from({
		input: s.string(),
		output: Schema.from<string>('output', (value) =>
			value === 'accepted'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Expected accepted output.'] }] },
		),
		run: () => ({ status: 'success', value: 'rejected' }),
	})
	const { store, engine, id } = await createAdmittedRoot(node, 'input')
	const entered = await enterActualInitialRoot(store, engine.fixtureResolver, engine.fixtureHeartbeat)
	expect(entered).toMatchObject({
		ok: true,
		value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
	})
	const after = await store.getCallWithRounds(id)
	if (!after || !('executed' in after.rounds[0]!)) throw new Error('Expected committed executed Round')
	expect(after.call.prepared).toMatchObject({ input: 'input' })
	expect(after.rounds[0].executed.outcome).toEqual({ status: 'success', value: 'rejected' })
	expectTerminalPair(after, {
		status: 'failure',
		error: {
			code: 'validation',
			boundary: 'output',
			errors: [{ path: [], messages: ['Expected accepted output.'] }],
		},
	})
})

it('settles pinned-load failure against the admitted reference without authored execution', async () => {
	let authoredEffects = 0
	const loadedReferences: Array<{ packageId: string; version: string }> = []
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => {
			authoredEffects += 1
			return { status: 'success', value: 'unused' }
		},
	})
	const failureResolver = new NodeResolver({
		sources: {
			catalog: new (class extends FixtureSource {
				override getVersion() {
					return Promise.resolve({ status: 'success' as const, value: { version: 'v2', description: '' } })
				}
				override getNode(packageId: string, version: string) {
					loadedReferences.push({ packageId, version })
					return Promise.resolve({ status: 'failure' as const, error: 'pinned package unavailable' })
				}
			})(node),
		},
	})
	const { store, id } = await createAdmittedRoot(node, 'input', failureResolver)
	const entered = await enterActualInitialRoot(store, failureResolver)
	expect(entered).toMatchObject({
		ok: true,
		value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
	})
	expect(loadedReferences).toEqual([{ packageId: 'pkg', version: 'v1' }])
	expect(authoredEffects).toBe(0)
	const after = await store.getCallWithRounds(id)
	const pinned = { ...rootReference, version: 'v1' }
	expect(after?.call.admitted.node).toEqual(pinned)
	expectTerminalPair(after, {
		status: 'failure',
		error: {
			code: 'resolution',
			node: pinned,
			cause: { code: 'acquisition', message: 'pinned package unavailable' },
		},
	})
	expect(after?.call.prepared).toBeUndefined()
	expect(after?.rounds[0]).not.toHaveProperty('executed')
})

it('holds preparation staged until commit and authored work observes the committed checkpoint', async () => {
	const preparedStaged = deferred()
	const releasePreparationStage = deferred()
	const preparedCommitted = deferred()
	const releaseAfterPreparationCommit = deferred()
	const reads: Array<Promise<unknown>> = []
	let authoredEffects = 0
	let externalReadFinished = false
	let preparedVisibleToAuthored = false
	let id = ''
	const store = new InMemoryStore()
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async () => {
			authoredEffects += 1
			const visible = await store.getCallWithRounds(id)
			preparedVisibleToAuthored = visible?.call.prepared?.input === 'prepared'
			return { status: 'success', value: 'raw' }
		},
	})
	const admissionEngine = createEngine(store, createResolver(node))
	const admission = await admissionEngine.admit({ node: rootReference, input: 'prepared' })
	if (!admission.ok) throw new Error('Expected committed admission')
	id = admission.value.id
	const engine = createEngine(store, createResolver(node))
	const originalSave = store.saveCallPrepared
	const originalTx = store.tx
	let inStoreTransaction = false
	let scope: ClaimScopePort | undefined
	const originalPrepare = node.prepare.bind(node)
	const prepareSpy = vi.spyOn(node, 'prepare').mockImplementation((context) => {
		expect(inStoreTransaction).toBe(true)
		expect(scope).toBeDefined()
		return originalPrepare(context)
	})
	store.saveCallPrepared = async (...args) => {
		await originalSave(...args)
		preparedStaged.resolve()
		await releasePreparationStage.promise
	}
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		const value = await originalTx(async () => {
			inStoreTransaction = true
			try {
				return await callback()
			} finally {
				inStoreTransaction = false
			}
		})
		const snapshot = await store.getCallWithRounds(id)
		if (snapshot?.call.prepared) {
			preparedCommitted.resolve()
			await releaseAfterPreparationCommit.promise
		}
		return value
	}
	const observer = new AsyncResource('G1 preparation observer')
	const operation = observe(
		enterActualInitialRoot(
			store,
			engine.fixtureResolver,
			engine.fixtureHeartbeat,
			(claim) => (scope = claim.scope),
		),
	)
	try {
		await waitForStage(preparedStaged.promise, operation)
		const externalRead = observer
			.runInAsyncScope(() => store.getCallWithRounds(id))
			.then((snapshot) => {
				externalReadFinished = true
				return snapshot
			})
		reads.push(externalRead)
		await yieldTurn()
		expect(externalReadFinished).toBe(false)
		expect(authoredEffects).toBe(0)
		releasePreparationStage.resolve()
		await preparedCommitted.promise
		const committedRead = await externalRead
		expect(committedRead).toMatchObject({ call: { prepared: { input: 'prepared' } } })
		expect(authoredEffects).toBe(0)
		releaseAfterPreparationCommit.resolve()
		expect(await operation).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'entered' } },
		})
		expect(prepareSpy).toHaveBeenCalledOnce()
		expect(scope).toBeDefined()
		expect(preparedVisibleToAuthored).toBe(true)
		expect(authoredEffects).toBe(1)
	} finally {
		releasePreparationStage.resolve()
		releaseAfterPreparationCommit.resolve()
		try {
			await Promise.allSettled([operation, ...reads])
		} finally {
			store.saveCallPrepared = originalSave
			store.tx = originalTx
			prepareSpy.mockRestore()
			observer.emitDestroy()
		}
	}
})

it('keeps pinned Source loading and authored execution outside Store tx and ClaimScope queue', async () => {
	const sourceStarted = deferred()
	const runStarted = deferred()
	const releaseSource = deferred()
	const releaseRun = deferred()
	const pending: Array<Promise<unknown>> = []
	let scope: ClaimScopePort | undefined
	let authoredEffects = 0
	const store = new InMemoryStore()
	let admittedId = ''
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async () => {
			authoredEffects += 1
			runStarted.resolve()
			await releaseRun.promise
			return { status: 'success', value: 'raw' }
		},
	})
	const sourceResolver = new NodeResolver({
		sources: {
			catalog: new (class extends FixtureSource {
				override getVersion() {
					return Promise.resolve({ status: 'success' as const, value: { version: 'v2', description: '' } })
				}
				override async getNode(packageId: string, version: string) {
					expect({ packageId, version }).toEqual({ packageId: 'pkg', version: 'v1' })
					const independent = await store.tx(() => store.getCall(admittedId))
					expect(independent?.id).toBe(admittedId)
					sourceStarted.resolve()
					await releaseSource.promise
					return { status: 'success' as const, value: node }
				}
			})(node),
		},
	})
	const admissionEngine = createEngine(store, createResolver(node))
	const admission = await admissionEngine.admit({ node: rootReference, input: '  input  ' })
	if (!admission.ok) throw new Error('Expected committed admission')
	admittedId = admission.value.id
	const engine = createEngine(store, sourceResolver)
	const operation = observe(
		enterActualInitialRoot(
			store,
			engine.fixtureResolver,
			engine.fixtureHeartbeat,
			(claim) => (scope = claim.scope),
		),
	)
	pending.push(operation)
	try {
		await waitForStage(sourceStarted.promise, operation)
		expect(await scope?.heartbeat()).toEqual({ ok: true, value: undefined })
		expect((await store.tx(() => store.getCall(admittedId)))?.id).toBe(admittedId)
		releaseSource.resolve()
		await waitForStage(runStarted.promise, operation)
		expect(authoredEffects).toBe(1)
		expect(await scope?.heartbeat()).toEqual({ ok: true, value: undefined })
		expect((await store.tx(() => store.getCall(admittedId)))?.id).toBe(admittedId)
		releaseRun.resolve()
		expect(await operation).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'entered' } },
		})
	} finally {
		releaseSource.resolve()
		releaseRun.resolve()
		try {
			if (scope) await scope.close()
		} finally {
			await Promise.allSettled(pending)
		}
	}
})

it('commits executed before real Node.settle receives the raw outcome', async () => {
	const executedStaged = deferred()
	const releaseExecutionStage = deferred()
	const executedCommitted = deferred()
	const releaseAfterExecutionCommit = deferred()
	const observer = new AsyncResource('G1 executed checkpoint observer')
	const reads: Array<Promise<unknown>> = []
	let externalReadFinished = false
	let settlementCalls = 0
	let settlementInput: unknown
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => ({ status: 'success', value: 'raw' }),
	})
	const { store, engine, id } = await createAdmittedRoot(node, 'input')
	const settle = node.settle.bind(node)
	const settleSpy = vi.spyOn(node, 'settle').mockImplementation((context) => {
		settlementCalls += 1
		settlementInput = context.getOutput()
		return settle(context)
	})
	const originalSave = store.saveRoundExecuted
	const originalTx = store.tx
	store.saveRoundExecuted = async (...args) => {
		await originalSave(...args)
		executedStaged.resolve()
		await releaseExecutionStage.promise
	}
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		const value = await originalTx(callback)
		const snapshot = await store.getCallWithRounds(id)
		if (!snapshot || !('executed' in snapshot.rounds[0]!)) return value
		if (!('settled' in snapshot.rounds[0])) {
			executedCommitted.resolve()
			await releaseAfterExecutionCommit.promise
		}
		return value
	}
	const operation = observe(enterActualInitialRoot(store, engine.fixtureResolver, engine.fixtureHeartbeat))
	try {
		await waitForStage(executedStaged.promise, operation)
		const externalRead = observer
			.runInAsyncScope(() => store.getCallWithRounds(id))
			.then((snapshot) => {
				externalReadFinished = true
				return snapshot
			})
		reads.push(externalRead)
		await yieldTurn()
		expect(externalReadFinished).toBe(false)
		expect(settlementCalls).toBe(0)
		releaseExecutionStage.resolve()
		await executedCommitted.promise
		const committed = await externalRead
		if (!committed || !('executed' in committed.rounds[0]!))
			throw new Error('Expected committed execution checkpoint')
		const raw = { status: 'success', value: 'raw' }
		expect(committed.rounds[0].executed.outcome).toEqual(raw)
		expect(committed.rounds[0].settled).toBeUndefined()
		expect(settlementCalls).toBe(0)
		releaseAfterExecutionCommit.resolve()
		expect(await operation).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'entered' } },
		})
		expect(settlementCalls).toBe(1)
		expect(settlementInput).toEqual(raw)
		expectTerminalPair(await store.getCallWithRounds(id), { status: 'success', value: 'raw' })
	} finally {
		releaseExecutionStage.resolve()
		releaseAfterExecutionCommit.resolve()
		try {
			await Promise.allSettled([operation, ...reads])
		} finally {
			store.saveRoundExecuted = originalSave
			store.tx = originalTx
			settleSpy.mockRestore()
			observer.emitDestroy()
		}
	}
})

it('maps an actual protected prepare-commit expiry to claim-lost and rolls back staged state', async () => {
	const originalNow = Date.now
	let now = 1_000
	const preparedStaged = deferred()
	const releasePreparation = deferred()
	let authoredEffects = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => {
			authoredEffects += 1
			return { status: 'success', value: 'unused' }
		},
	})
	const { store, id } = await createAdmittedRoot(node, 'input', createResolver(node), {
		intervalMs: 50_000,
		timeoutMs: 60_000,
	})
	const before = await store.getCallWithRounds(id)
	const settleSpy = vi.spyOn(node, 'settle')
	const originalSave = store.saveCallPrepared
	let operation: Promise<Observed<Awaited<ReturnType<typeof enterActualInitialRoot>>>> | undefined
	Date.now = () => now
	store.saveCallPrepared = async (...args) => {
		await originalSave(...args)
		preparedStaged.resolve()
		await releasePreparation.promise
	}
	try {
		operation = observe(enterActualInitialRoot(store, createResolver(node)))
		await waitForStage(preparedStaged.promise, operation)
		now = 61_001
		releasePreparation.resolve()
		expect(await operation).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'entered', value: { ok: false, error: { type: 'claim-lost' } } } },
		})
		expect(authoredEffects).toBe(0)
		expect(settleSpy).not.toHaveBeenCalled()
		const after = await store.getCallWithRounds(id)
		expect(after?.call.prepared).toBeUndefined()
		expect(after?.call.settled).toBeUndefined()
		expect(after?.rounds[0]?.settled).toBeUndefined()
		if (after && 'executed' in after.rounds[0]!) expect(after.rounds[0].executed).toBeUndefined()
		expect(after?.rounds[0]?.claimed?.token).toEqual(expect.any(String))
		expect(after?.rounds[0]?.queued).toEqual(before?.rounds[0]?.queued)
		expect(await store.getCall(id)).toMatchObject({ id, admitted: { input: 'input' } })
	} finally {
		releasePreparation.resolve()
		try {
			if (operation) await operation
		} finally {
			store.saveCallPrepared = originalSave
			settleSpy.mockRestore()
			Date.now = originalNow
		}
	}
})

it('maps a named real Store precommit exception to storage and rolls back staged preparation', async () => {
	const preparedStaged = deferred()
	const failure = new Error('real Store transaction failed before commit')
	let authoredEffects = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => {
			authoredEffects += 1
			return { status: 'success', value: 'unused' }
		},
	})
	const { store, engine, id } = await createAdmittedRoot(node, 'input')
	const original = await store.getCallWithRounds(id)
	const originalSave = store.saveCallPrepared
	store.saveCallPrepared = async (...args) => {
		await originalSave(...args)
		preparedStaged.resolve()
		throw failure
	}
	const operation = observe(enterActualInitialRoot(store, engine.fixtureResolver, engine.fixtureHeartbeat))
	try {
		await waitForStage(preparedStaged.promise, operation)
		expect(await operation).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'entered', value: { ok: false, error: { type: 'storage' } } } },
		})
		expect(authoredEffects).toBe(0)
		const after = await store.getCallWithRounds(id)
		expect(after?.call.prepared).toBeUndefined()
		expect(after?.call.settled).toBeUndefined()
		expect(after?.rounds[0]?.settled).toBeUndefined()
		if (after && 'executed' in after.rounds[0]!) expect(after.rounds[0].executed).toBeUndefined()
		expect(after?.rounds[0]?.claimed?.token).toEqual(expect.any(String))
		expect(after?.rounds[0]?.queued).toEqual(original?.rounds[0]?.queued)
		expect(await store.getCall(id)).toMatchObject({ id, admitted: { input: 'input' } })
	} finally {
		try {
			await operation
		} finally {
			store.saveCallPrepared = originalSave
		}
	}
})

it('keeps the matching terminal Call and Round invisible while their real transaction is held', async () => {
	const originalNow = Date.now
	const now = 1_000
	Date.now = () => now
	let activeCallId = ''
	const store = new InMemoryStore()
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => ({ status: 'success', value: 'terminal' }),
	})
	const engine = createEngine(store, createResolver(node), undefined, { intervalMs: 50_000, timeoutMs: 60_000 })
	const admission = await engine.admit({ node: rootReference, input: '  input  ' })
	if (!admission.ok) throw new Error('Expected committed admission')
	activeCallId = admission.value.id
	const originalSaveRoundSettled = store.saveRoundSettled
	const originalSaveCallSettled = store.saveCallSettled
	const stagedTerminalWrites = deferred()
	const releaseTerminalTransaction = deferred()
	const originalTx = store.tx
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> =>
		originalTx(async () => {
			const value = await callback()
			const current = await store.getCallWithRounds(activeCallId)
			if (current?.rounds[0]?.settled) {
				stagedTerminalWrites.resolve()
				await releaseTerminalTransaction.promise
			}
			return value
		})
	store.saveRoundSettled = async (...args) => originalSaveRoundSettled(...args)
	store.saveCallSettled = async (...args) => originalSaveCallSettled(...args)
	const operation = observe(enterActualInitialRoot(store, engine.fixtureResolver, engine.fixtureHeartbeat))
	const observer = new AsyncResource('G1 terminal pair observer')
	const reads: Array<Promise<unknown>> = []
	let roundReadFinished = false
	let callReadFinished = false
	try {
		await waitForStage(stagedTerminalWrites.promise, operation)
		const roundRead = observer
			.runInAsyncScope(() => store.getCallWithRounds(activeCallId))
			.then((snapshot) => {
				roundReadFinished = true
				return snapshot
			})
		const callRead = observer
			.runInAsyncScope(() => store.getCall(activeCallId))
			.then((call) => {
				callReadFinished = true
				return call
			})
		reads.push(roundRead, callRead)
		await yieldTurn()
		expect(roundReadFinished).toBe(false)
		expect(callReadFinished).toBe(false)
		releaseTerminalTransaction.resolve()
		expect(await operation).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'entered' } },
		})
		const [snapshot, call] = await Promise.all([roundRead, callRead])
		if (!snapshot) throw new Error('Expected authoritative Call history')
		const outcome = { status: 'success', value: 'terminal' }
		expectTerminalPair(snapshot, outcome)
		expect(call?.settled?.outcome).toEqual(outcome)
		expect(call?.settled?.at).toBeInstanceOf(Date)
	} finally {
		releaseTerminalTransaction.resolve()
		try {
			await Promise.allSettled([operation, ...reads])
		} finally {
			store.saveRoundSettled = originalSaveRoundSettled
			store.tx = originalTx
			store.saveCallSettled = originalSaveCallSettled
			observer.emitDestroy()
			Date.now = originalNow
		}
	}
})

function watchTerminalCommits(store: InMemoryStore) {
	const originalTx = store.tx
	const originalRead = store.getCallWithRounds
	const waiters = new Map<string, ReturnType<typeof deferred<Awaited<ReturnType<Store['getCallWithRounds']>>>>>()
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> => {
		const value = await originalTx(callback)
		for (const [id, waiter] of waiters) {
			try {
				const snapshot = await originalRead(id)
				if (snapshot?.call.settled) waiter.resolve(snapshot)
			} catch (error: unknown) {
				waiter.reject(error)
			}
		}
		return value
	}
	return {
		watch(id: string) {
			const waiter = deferred<Awaited<ReturnType<Store['getCallWithRounds']>>>()
			waiters.set(id, waiter)
			return waiter.promise.then((snapshot) => {
				if (!snapshot) throw new Error('Expected committed terminal Call history')
				return snapshot
			})
		},
		restore() {
			store.tx = originalTx
		},
	}
}

function createConsumerTest(engine: TestEngine) {
	return engineResponsibility(engine).consume()
}

function engineResponsibility(engine: TestEngine) {
	return engine.testResponsibility
}

it('keeps the actual consume loop alive through hints and consumes the next root after publish rejection', async () => {
	const store = new InMemoryStore()
	const active = deferred()
	const firstRunStarted = deferred()
	const releaseFirstRun = deferred()
	const callbacks: Array<() => void> = []
	const effects: string[] = []
	let subscriptionActive = false
	let publications = 0
	let unsubscribes = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async (context) => {
			effects.push(context.getInput())
			if (effects.length === 1) {
				firstRunStarted.resolve()
				await releaseFirstRun.promise
			}
			return { status: 'success', value: context.getInput() }
		},
	})
	const engine = createEngine(
		store,
		createResolver(node),
		async () => {
			publications += 1
			if (publications === 1) throw new Error('postcommit hint unavailable')
			return Promise.resolve()
		},
		undefined,
		(onWork) => {
			subscriptionActive = true
			callbacks.push(onWork)
			active.resolve()
			return Promise.resolve(() => {
				unsubscribes += 1
				subscriptionActive = false
			})
		},
	)
	const originalScan = store.getQueuedRound
	let emptyScanReached = false
	store.getQueuedRound = async () => {
		expect(subscriptionActive).toBe(true)
		const candidate = await originalScan()
		if (candidate === null && !emptyScanReached) emptyScanReached = true
		return candidate
	}
	const terminals = watchTerminalCommits(store)
	const consumer = createConsumerTest(engine).run()
	try {
		await active.promise
		await vi.waitFor(() => expect(emptyScanReached).toBe(true))
		const firstAdmission = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'first',
		})
		if (!firstAdmission.ok) throw new Error('Expected first committed root')
		const firstTerminal = terminals.watch(firstAdmission.value.id)
		callbacks[0]?.()
		await firstRunStarted.promise
		const secondAdmission = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'second',
		})
		if (!secondAdmission.ok) throw new Error('Expected second committed root')
		const secondTerminal = terminals.watch(secondAdmission.value.id)
		callbacks[0]?.()
		callbacks[0]?.()
		await yieldTurn()
		expect(effects).toEqual(['first'])
		releaseFirstRun.resolve()
		const first = await firstTerminal
		expectTerminalPair(first, { status: 'success', value: 'first' })
		const second = await secondTerminal
		expectTerminalPair(second, { status: 'success', value: 'second' })
		expect(emptyScanReached).toBe(true)
		expect(effects).toEqual(['first', 'second'])
		await vi.waitFor(() => expect(publications).toBe(2))
	} finally {
		releaseFirstRun.resolve()
		engineResponsibility(engine).stopConsumers()
		try {
			await consumer
		} finally {
			store.getQueuedRound = originalScan
			terminals.restore()
		}
	}
	expect(unsubscribes).toBe(1)
})

it('uses real competing consumes to select one claim and prevents a busy winner taking a second root', async () => {
	const store = new InMemoryStore()
	const firstRunStarted = deferred()
	const releaseFirstRun = deferred()
	const loadStarted = deferred<string>()
	const releaseLoad = deferred()
	const bothDiscovered = deferred()
	const releaseDiscovery = deferred()
	const claimStaged = deferred()
	const releaseClaim = deferred()
	const callbacks: Array<() => void> = []
	const loads: Array<{ owner: string; firstRunBusy: boolean }> = []
	const effects: string[] = []
	let firstRunReleased = false
	let discoveryCount = 0
	let discoveryOpen = true
	let claimHeld = false
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async (context) => {
			const input = context.getInput()
			effects.push(input)
			if (input === 'one') {
				firstRunStarted.resolve()
				await releaseFirstRun.promise
				firstRunReleased = true
			}
			return { status: 'success', value: input }
		},
	})
	const firstAdmission = await createEngine(store, createResolver(node)).admit({ node: rootReference, input: 'one' })
	if (!firstAdmission.ok) throw new Error('Expected first committed root')
	const resolver = (owner: string) =>
		createResolver(node, async () => {
			loads.push({ owner, firstRunBusy: !firstRunReleased })
			if (loads.length === 1) {
				loadStarted.resolve(owner)
				await releaseLoad.promise
			}
		})
	const engineA = createEngine(store, resolver('A'), undefined, undefined, (signal) => {
		callbacks.push(signal)
		return Promise.resolve(() => {})
	})
	const engineB = createEngine(store, resolver('B'), undefined, undefined, (signal) => {
		callbacks.push(signal)
		return Promise.resolve(() => {})
	})
	const originalScan = store.getQueuedRound
	const originalTx = store.tx
	store.getQueuedRound = async () => {
		const candidate = await originalScan()
		if (discoveryOpen && candidate?.callId === firstAdmission.value.id) {
			discoveryCount += 1
			if (discoveryCount === 2) bothDiscovered.resolve()
			await releaseDiscovery.promise
		}
		return candidate
	}
	store.tx = async <Value>(callback: () => Promise<Value>): Promise<Value> =>
		originalTx(async () => {
			const value = await callback()
			const snapshot = await store.getCallWithRounds(firstAdmission.value.id)
			if (!claimHeld && snapshot?.rounds[0]?.claimed) {
				claimHeld = true
				claimStaged.resolve()
				await releaseClaim.promise
			}
			return value
		})
	const terminals = watchTerminalCommits(store)
	const firstTerminal = terminals.watch(firstAdmission.value.id)
	const pending = [engineA.consume(), engineB.consume()]
	try {
		await bothDiscovered.promise
		discoveryOpen = false
		releaseDiscovery.resolve()
		await waitForStage(claimStaged.promise, observeFirstCompletion(pending))
		expect(loads).toEqual([])
		expect(effects).toEqual([])
		releaseClaim.resolve()
		const winner = await loadStarted.promise
		await yieldTurn()
		expect(loads.filter((entry) => entry.firstRunBusy)).toHaveLength(1)
		const secondAdmission = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'two',
		})
		if (!secondAdmission.ok) throw new Error('Expected second committed root')
		const secondTerminal = terminals.watch(secondAdmission.value.id)
		callbacks.forEach((signal) => signal())
		await secondTerminal
		expect(loads.filter((entry) => entry.owner === winner)).toHaveLength(1)
		const thirdAdmission = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'three',
		})
		if (!thirdAdmission.ok) throw new Error('Expected third committed root')
		const thirdTerminal = terminals.watch(thirdAdmission.value.id)
		callbacks.forEach((signal) => signal())
		await yieldTurn()
		expect(loads.filter((entry) => entry.owner === winner)).toHaveLength(1)
		releaseLoad.resolve()
		await firstRunStarted.promise
		await yieldTurn()
		expect(loads.filter((entry) => entry.owner === winner)).toHaveLength(1)
		releaseFirstRun.resolve()
		const [first, third] = await Promise.all([firstTerminal, thirdTerminal])
		expectTerminalPair(first, { status: 'success', value: 'one' })
		expectTerminalPair(third, { status: 'success', value: 'three' })
		expect(effects.sort()).toEqual(['one', 'three', 'two'])
	} finally {
		discoveryOpen = false
		releaseDiscovery.resolve()
		releaseClaim.resolve()
		releaseLoad.resolve()
		releaseFirstRun.resolve()
		engineResponsibility(engineA).stopConsumers()
		engineResponsibility(engineB).stopConsumers()
		try {
			await Promise.allSettled(pending)
		} finally {
			store.getQueuedRound = originalScan
			store.tx = originalTx
			terminals.restore()
		}
	}
})

it('keeps two consume calls on one Engine isolated and scans after timed subscription retry', async () => {
	vi.useFakeTimers()
	const store = new InMemoryStore()
	const firstScan = deferred()
	const callbacks: Array<() => void> = []
	const effects: string[] = []
	let subscriptionAttempts = 0
	let scans = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: (context) => {
			effects.push(context.getInput())
			return { status: 'success', value: context.getInput() }
		},
	})
	const engine = createEngine(store, createResolver(node), undefined, undefined, (signal) => {
		subscriptionAttempts += 1
		if (subscriptionAttempts === 1) throw new Error('subscription transport refused')
		callbacks.push(signal)
		return Promise.resolve(() => {})
	})
	const originalScan = store.getQueuedRound
	store.getQueuedRound = async () => {
		scans += 1
		if (scans === 1) firstScan.resolve()
		return originalScan()
	}
	const terminals = watchTerminalCommits(store)
	const pending = [createConsumerTest(engine).run(), createConsumerTest(engine).run()]
	try {
		await firstScan.promise
		const states = [...engineResponsibility(engine).consumers]
		expect(states).toHaveLength(2)
		const generations = states.map((state) => state.wakeGeneration)
		const firstWaking = callbacks.filter((signal) => {
			const before = states.map((state) => state.wakeGeneration)
			signal()
			return states.some((state, stateIndex) => state.wakeGeneration !== before[stateIndex])
		})
		expect(firstWaking).toHaveLength(1)
		const changed = states.filter((state, index) => state.wakeGeneration !== generations[index])
		expect(changed).toHaveLength(1)
		const other = states.find((state) => state !== changed[0])
		if (other) expect(other.wakeGeneration).toBe(generations[states.indexOf(other)])
		const admission = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'without-hint',
		})
		if (!admission.ok) throw new Error('Expected committed root without hint')
		const terminal = terminals.watch(admission.value.id)
		await vi.advanceTimersByTimeAsync(1_000)
		const snapshot = await terminal
		expectTerminalPair(snapshot, { status: 'success', value: 'without-hint' })
		expect(subscriptionAttempts).toBeGreaterThanOrEqual(3)
		expect(scans).toBeGreaterThanOrEqual(2)
		expect(effects).toEqual(['without-hint'])
	} finally {
		engineResponsibility(engine).stopConsumers()
		try {
			await Promise.allSettled(pending)
		} finally {
			store.getQueuedRound = originalScan
			terminals.restore()
			vi.useRealTimers()
		}
	}
})

it('drains an idle consume and rejects on a single failed unsubscribe without reclassifying committed work', async () => {
	const store = new InMemoryStore()
	const active = deferred()
	const failure = new Error('named unsubscribe failure')
	let unsubscribeCalls = 0
	const node = createNode()
	const releaseUnsubscribe = deferred()
	const engine = createEngine(store, createResolver(node), undefined, undefined, () => {
		active.resolve()
		return Promise.resolve(() =>
			releaseUnsubscribe.promise.then(() => {
				unsubscribeCalls += 1
				throw failure
			}),
		)
	})
	const consumer = createConsumerTest(engine).run()
	const observed = observe(consumer)
	try {
		await active.promise
		const state = [...engineResponsibility(engine).consumers][0]
		if (!state) throw new Error('Expected idle test consumer state')
		state.stop()
		await vi.waitFor(() => expect(unsubscribeCalls).toBe(0))
		releaseUnsubscribe.resolve()
		await expect(consumer).rejects.toBe(failure)
		expect(await observed).toEqual({ status: 'rejected', error: failure })
		expect(unsubscribeCalls).toBe(1)
		expect(state.timer).toBeUndefined()
		expect(state.wake).toBeUndefined()
		expect(engineResponsibility(engine).consumers.size).toBe(0)
	} finally {
		releaseUnsubscribe.resolve()
		engineResponsibility(engine).stopConsumers()
		await Promise.allSettled([consumer, observed])
	}
})

it('wakes an actual consumer when a root arrives across its empty-scan wait boundary', async () => {
	const store = new InMemoryStore()
	const emptyScan = deferred()
	const releaseEmptyScan = deferred()
	const active = deferred()
	let callback: (() => void) | undefined
	let held = false
	let effects = 0
	const node = createNode(() => {
		effects += 1
	})
	const engine = createEngine(store, createResolver(node), undefined, undefined, async (signal) => {
		callback = signal
		active.resolve()
		return Promise.resolve(() => {})
	})
	const originalScan = store.getQueuedRound
	store.getQueuedRound = async () => {
		const candidate = await originalScan()
		if (candidate === null && !held) {
			held = true
			emptyScan.resolve()
			await releaseEmptyScan.promise
		}
		return candidate
	}
	const terminals = watchTerminalCommits(store)
	const consumer = createConsumerTest(engine).run()
	let terminal: Promise<Awaited<ReturnType<typeof store.getCallWithRounds>>> | undefined
	try {
		await active.promise
		await emptyScan.promise
		const admission = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'boundary',
		})
		if (!admission.ok) throw new Error('Expected committed root')
		terminal = terminals.watch(admission.value.id)
		callback?.()
		releaseEmptyScan.resolve()
		const snapshot = await terminal
		expectTerminalPair(snapshot, { status: 'success', value: 'boundary' })
		expect(effects).toBe(1)
	} finally {
		releaseEmptyScan.resolve()
		engineResponsibility(engine).stopConsumers()
		try {
			await consumer
		} finally {
			store.getQueuedRound = originalScan
			terminals.restore()
		}
	}
})

it('drains actual attempt and subscription cleanup independently on managed consumer exit', async () => {
	const store = new InMemoryStore()
	const active = deferred()
	const runStarted = deferred()
	const releaseRun = deferred()
	const runError = new Error('authored work failed')
	const cleanupError = new Error('subscription cleanup failed')
	const cleanupCalls = { value: 0 }
	let clearedHeartbeat = 0
	const clear = globalThis.clearInterval
	const clearSpy = vi.spyOn(globalThis, 'clearInterval').mockImplementation((timer) => {
		clearedHeartbeat += 1
		return clear(timer)
	})
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async () => {
			runStarted.resolve()
			await releaseRun.promise
			throw runError
		},
	})
	const cleanupRejected = deferred()
	const releaseCleanup = deferred()
	const engine = createEngine(store, createResolver(node), undefined, undefined, () => {
		active.resolve()
		return Promise.resolve(async () => {
			cleanupCalls.value += 1
			await releaseCleanup.promise
			cleanupRejected.resolve()
			throw cleanupError
		})
	})
	const admission = await createEngine(store, createResolver(node)).admit({ node: rootReference, input: 'drain' })
	if (!admission.ok) throw new Error('Expected committed root')
	const consumer = createConsumerTest(engine).run()
	const observed = observe(consumer)
	try {
		await active.promise
		await runStarted.promise
		const state = [...engineResponsibility(engine).consumers][0]
		if (!state) throw new Error('Expected active consumer lifecycle')
		state.stop()
		expect(state.attempt).toBeInstanceOf(Promise)
		releaseRun.resolve()
		await vi.waitFor(() => expect(cleanupCalls.value).toBe(1))
		await new Promise<void>((resolve) => setImmediate(resolve))
		releaseCleanup.resolve()
		await cleanupRejected.promise
		await expect(observed).resolves.toEqual({ status: 'rejected', error: cleanupError })
		expect(cleanupCalls.value).toBe(1)
		expect(clearedHeartbeat).toBeGreaterThan(0)
		expect(engineResponsibility(engine).consumers.size).toBe(0)
		expect(await store.getCallWithRounds(admission.value.id)).toMatchObject({
			call: { settled: { outcome: { status: 'failure', error: { code: 'execution', phase: 'execute' } } } },
		})
	} finally {
		releaseRun.resolve()
		releaseCleanup.resolve()
		engineResponsibility(engine).stopConsumers()
		await Promise.allSettled([consumer, observed])
		clearSpy.mockRestore()
	}
})

it('resolves a managed idle exit without leaving its actual timer or subscription active', async () => {
	const store = new InMemoryStore()
	const active = deferred()
	const releaseInitialization = deferred()
	let unsubscribeCalls = 0
	let callback: (() => void) | undefined
	const engine = createEngine(store, createResolver(createNode()), undefined, undefined, (signal) => {
		callback = signal
		active.resolve()
		return releaseInitialization.promise.then(() => () => {
			unsubscribeCalls += 1
		})
	})
	const consumer = createConsumerTest(engine).run()
	const observed = observe(consumer)
	try {
		await active.promise
		releaseInitialization.resolve()
		const state = [...engineResponsibility(engine).consumers][0]
		if (!state) throw new Error('Expected actual idle consumer state')
		const firstScanGeneration = state.wakeGeneration
		const secondScanGeneration = state.wakeGeneration
		callback?.()
		expect(state.wakeGeneration).toBeGreaterThan(Math.max(firstScanGeneration, secondScanGeneration))
		await vi.waitFor(() => expect(state.timer).toBeDefined())
		state.stop()
		await expect(consumer).resolves.toBeUndefined()
		expect(await observed).toEqual({ status: 'fulfilled', value: undefined })
		expect(unsubscribeCalls).toBe(1)
		expect(state.timer).toBeUndefined()
		expect(state.wake).toBeUndefined()
		expect(state.attempt).toBeUndefined()
		expect(engineResponsibility(engine).consumers.size).toBe(0)
	} finally {
		releaseInitialization.resolve()
		engineResponsibility(engine).stopConsumers()
		await Promise.allSettled([consumer, observed])
	}
})

it('returns child terminal outcomes directly and propagates a refused child read as claim-lost', async () => {
	const observedOutcomes: unknown[] = []
	const parentNode = Node.from({
		input: s.string(),
		output: s.string(),
		run: async (context) => {
			observedOutcomes.push(await context.getChildOutcome('child'))
			return { status: 'success', value: 'parent' }
		},
	})
	const childNode = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => ({ status: 'success', value: 'child terminal' }),
	})
	const store = new InMemoryStore()
	const parentEngine = createEngine(store, createResolver(parentNode))
	const parentAdmission = await parentEngine.admit({ node: rootReference, input: 'parent' })
	if (!parentAdmission.ok) throw new Error('Expected parent admission')
	const parentCall = await store.getCall(parentAdmission.value.id)
	if (!parentCall) throw new Error('Expected parent Call')
	const childId = await store.tx(() =>
		store.createCall({
			node: parentCall.admitted.node,
			input: 'child',
			tree: [{ id: parentCall.id, from: 0, key: 'child' }],
		}),
	)
	const parentClaim = await acquireOldest(parentEngine.fixtureStore, parentEngine.fixtureHeartbeat)
	if (!parentClaim.ok || parentClaim.value.status !== 'acquired' || parentClaim.value.call.id !== parentCall.id)
		throw new Error('Expected to hold the parent claim before child execution')
	try {
		const childEngine = createEngine(store, createResolver(childNode))
		const childExecution = await engineResponsibility(childEngine).enterClaimedWork((claim) =>
			engineResponsibility(childEngine).runInitialRoot(claim),
		)
		expect(childExecution).toMatchObject({
			ok: true,
			value: { status: 'entered', value: { ok: true, value: { status: 'terminal' } } },
		})
		expectTerminalPair(await store.getCallWithRounds(childId), { status: 'success', value: 'child terminal' })
		const parentResult = await engineResponsibility(parentEngine).runInitialRoot(parentClaim.value)
		expect(parentResult).toEqual({ ok: true, value: { status: 'terminal' } })
		expect(observedOutcomes).toEqual([{ ok: true, value: { status: 'success', value: 'child terminal' } }])
	} finally {
		await parentClaim.value.scope.close()
	}

	const refusalObserved: unknown[] = []
	let refusedScope: ClaimScopePort | undefined
	const refusalNode = Node.from({
		input: s.string(),
		output: s.string(),
		run: async (context) => {
			refusalObserved.push(await context.getChildOutcome('refused'))
			return { status: 'success', value: 'parent' }
		},
	})
	const refusalEngine = createEngine(store, createResolver(refusalNode))
	const refusalAdmission = await refusalEngine.admit({ node: rootReference, input: 'parent' })
	if (!refusalAdmission.ok) throw new Error('Expected refusal fixture admission')
	const originalIsDue = store.isDue
	store.isDue = () => Promise.reject(new ClaimAuthorityError('live-claim validation'))
	try {
		const acquiredRefusal = await engineResponsibility(refusalEngine).acquireOldest()
		if (!acquiredRefusal.ok || acquiredRefusal.value.status !== 'acquired')
			throw new Error('Expected real refusal claim')
		refusedScope = acquiredRefusal.value.scope
		const refusalExecution = await engineResponsibility(refusalEngine).runInitialRoot(acquiredRefusal.value)
		expect(refusalExecution).toMatchObject({
			ok: false,
			error: { type: 'claim-lost' },
		})
		expect(refusalObserved).toEqual([{ ok: false, error: { type: 'claim-lost' } }])
		let laterOperationEntered = false
		expect(await refusedScope?.transaction(() => Promise.resolve((laterOperationEntered = true)))).toEqual({
			ok: false,
			error: { type: 'claim-lost' },
		})
		expect(laterOperationEntered).toBe(false)
		expect(await refusedScope?.close()).toEqual({ type: 'claim-lost' })
	} finally {
		store.isDue = originalIsDue
		if (refusedScope) await refusedScope.close()
	}
})

it('closes the ClaimScope after an explicit expired-child guard and rejects queued work', async () => {
	const originalNow = Date.now
	let now = 1_000
	const guardReached = deferred()
	const releaseGuard = deferred()
	const observedChildOutcomes: unknown[] = []
	const observedExpiry: boolean[] = []
	let authoredEffects = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async (context) => {
			authoredEffects += 1
			now = 61_001
			observedChildOutcomes.push(await context.getChildOutcome('missing'))
			return { status: 'success', value: 'must not execute checkpoint' }
		},
	})
	const store = new InMemoryStore()
	const engine = createEngine(store, createResolver(node))
	const originalIsDue = store.isDue
	const originalHeartbeat = store.saveRoundHeartbeat
	let heartbeatWrites = 0
	let scope: ClaimScopePort | undefined
	let operation: Promise<Observed<Awaited<ReturnType<typeof enterActualInitialRoot>>>> | undefined
	let queuedHeartbeat: ReturnType<ClaimScopePort['heartbeat']> | undefined
	Date.now = () => now
	try {
		const admission = await engine.admit({ node: rootReference, input: '  input  ' })
		if (!admission.ok) throw new Error('Expected committed root admission')
		store.isDue = async (deadline) => {
			const due = await originalIsDue(deadline)
			observedExpiry.push(due)
			guardReached.resolve()
			await releaseGuard.promise
			return due
		}
		store.saveRoundHeartbeat = async (...args) => {
			heartbeatWrites += 1
			return originalHeartbeat(...args)
		}
		operation = observe(
			enterActualInitialRoot(
				store,
				createResolver(node),
				{ intervalMs: 30_000, timeoutMs: 60_000 },
				(claim) => (scope = claim.scope),
			),
		)
		await waitForStage(guardReached.promise, operation)
		expect(observedExpiry).toEqual([true])
		if (!scope) throw new Error('Expected the actual initial-root ClaimScope')
		queuedHeartbeat = scope.heartbeat()
		releaseGuard.resolve()
		expect(await operation).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'entered', value: { ok: false, error: { type: 'claim-lost' } } } },
		})
		expect(await queuedHeartbeat).toEqual({ ok: false, error: { type: 'claim-lost' } })
		expect(observedChildOutcomes).toEqual([{ ok: false, error: { type: 'claim-lost' } }])
		expect(authoredEffects).toBe(1)
		expect(heartbeatWrites).toBe(0)
		let laterOperationEntered = false
		expect(await scope.transaction(() => Promise.resolve((laterOperationEntered = true)))).toEqual({
			ok: false,
			error: { type: 'claim-lost' },
		})
		expect(laterOperationEntered).toBe(false)
		expect(await scope.close()).toEqual({ type: 'claim-lost' })
		const after = await store.getCallWithRounds(admission.value.id)
		expect(after?.call.prepared).toMatchObject({ input: '  input  ' })
		expect(after?.call.settled).toBeUndefined()
		expect(after?.rounds[0]?.settled).toBeUndefined()
		if (after && 'executed' in after.rounds[0]!) expect(after.rounds[0].executed).toBeUndefined()
	} finally {
		releaseGuard.resolve()
		if (operation) await operation
		if (queuedHeartbeat) await queuedHeartbeat
		if (scope) await scope.close()
		store.isDue = originalIsDue
		store.saveRoundHeartbeat = originalHeartbeat
		Date.now = originalNow
	}
})

it('forwards a handled consumer-attempt failure before an unreachable stage and keeps the loop live', async () => {
	const store = new InMemoryStore()
	const active = deferred()
	const retryAttemptReady = deferred<{ outcome: Promise<Observed<unknown>> }>()
	const retryAttemptStarted = deferred<void>()
	const unreachableStage = deferred()
	const callbacks: Array<() => void> = []
	const effects: string[] = []
	const scanFailure = new Error('named transient consumer scan failure')
	let failNextScan = false
	let observeRetryAttempt = false
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: (context) => {
			effects.push(context.getInput())
			return { status: 'success', value: context.getInput() }
		},
	})
	const engine = createEngine(store, createResolver(node), undefined, undefined, (signal) => {
		callbacks.push(signal)
		active.resolve()
		return Promise.resolve(() => {})
	})
	const runtime = engineResponsibility(engine)
	const originalEnter = runtime.enterClaimedWork.bind(runtime)
	let observeFailedAttempt = false
	let observedAttempt: Promise<Observed<unknown>> | undefined
	const attemptStarted = deferred<void>()
	runtime.enterClaimedWork = (operation, onClose) => {
		const attempt = originalEnter(operation, onClose)
		if (observeFailedAttempt) {
			observedAttempt = observe(attempt)
			attemptStarted.resolve()
		}
		return attempt
	}
	const originalScan = store.getQueuedRound
	store.getQueuedRound = async () => {
		await yieldTurn()
		if (failNextScan) {
			failNextScan = false
			throw scanFailure
		}
		if (observeRetryAttempt) {
			observeRetryAttempt = false
			retryAttemptStarted.resolve()
			const state = [...runtime.consumers][0]
			if (!state?.attempt) throw new Error('Expected actual consumer attempt before retry scan')
			retryAttemptReady.resolve({ outcome: observe(state.attempt) })
		}
		return originalScan()
	}
	const terminals = watchTerminalCommits(store)
	const consumer = createConsumerTest(engine).run()
	const observedConsumer = observe(consumer)
	try {
		await active.promise
		await vi.waitFor(() => expect([...runtime.consumers][0]?.waiting).toBe(true))
		const admission = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'retry-after-store-failure',
		})
		if (!admission.ok) throw new Error('Expected committed root for consumer retry')
		const terminal = terminals.watch(admission.value.id)
		failNextScan = true
		const state = [...runtime.consumers][0]
		if (!state?.waiting || !state.wake)
			throw new Error('Expected consumer idle waiter before the injected Store failure')
		observeFailedAttempt = true
		state.wake()
		await waitForStage(attemptStarted.promise, observedConsumer)
		if (!observedAttempt) throw new Error('Expected observed consumer attempt before its Store scan')
		const actualAttemptOutcome = observedAttempt
		await expect(waitForStage(unreachableStage.promise, actualAttemptOutcome)).rejects.toMatchObject({
			message: 'Operation completed before stage',
			cause: { ok: false, error: { type: 'storage' } },
		})
		await yieldTurn()
		expect(runtime.consumers).toHaveLength(1)
		expect([...runtime.consumers][0]?.waiting).toBe(true)
		expect(await store.getQueuedRound()).toEqual({ callId: admission.value.id, order: 0 })
		expect(effects).toEqual([])

		const retryState = [...runtime.consumers][0]
		if (!retryState?.waiting || !retryState.wake) throw new Error('Expected live consumer idle waiter before retry')
		observeRetryAttempt = true
		retryState.wake()
		await waitForStage(retryAttemptReady.promise, observedConsumer)
		const { outcome: retryAttempt } = await retryAttemptReady.promise
		const snapshot = await waitForStage(terminal, observedConsumer, retryAttempt)
		expect(await retryAttempt).toMatchObject({ status: 'fulfilled' })
		expectTerminalPair(snapshot, { status: 'success', value: 'retry-after-store-failure' })
		expect(effects).toEqual(['retry-after-store-failure'])
	} finally {
		runtime.stopConsumers()
		try {
			await Promise.allSettled([consumer, observedConsumer])
		} finally {
			store.getQueuedRound = originalScan
			terminals.restore()
		}
	}
})

it('keeps the actual consumer live after precommit storage rollback and processes a later hinted root without replay', async () => {
	const store = new InMemoryStore()
	const active = deferred()
	const failedPreparation = deferred()
	const callbacks: Array<() => void> = []
	const effects: string[] = []
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: (context) => {
			effects.push(context.getInput())
			return { status: 'success', value: context.getInput() }
		},
	})
	const engine = createEngine(store, createResolver(node), undefined, undefined, (signal) => {
		callbacks.push(signal)
		active.resolve()
		return Promise.resolve(() => {})
	})
	const originalSave = store.saveCallPrepared
	let failedCallId = ''
	store.saveCallPrepared = async (...args) => {
		await originalSave(...args)
		if (args[0] === failedCallId) {
			failedPreparation.resolve()
			throw new Error('precommit Store refusal after staged preparation')
		}
	}
	const terminals = watchTerminalCommits(store)
	const consumer = createConsumerTest(engine).run()
	try {
		await active.promise
		const first = await createEngine(store, createResolver(node)).admit({ node: rootReference, input: 'rollback' })
		if (!first.ok) throw new Error('Expected first admitted root')
		failedCallId = first.value.id
		callbacks[0]?.()
		await failedPreparation.promise
		await vi.waitFor(() => expect([...engineResponsibility(engine).consumers][0]?.waiting).toBe(true))
		const rolledBack = await store.getCallWithRounds(first.value.id)
		expect(rolledBack?.call.prepared).toBeUndefined()
		expect(rolledBack?.call.settled).toBeUndefined()
		expect(rolledBack?.rounds[0]?.settled).toBeUndefined()
		expect(effects).toEqual([])
		store.saveCallPrepared = originalSave

		const second = await createEngine(store, createResolver(node)).admit({ node: rootReference, input: 'later' })
		if (!second.ok) throw new Error('Expected later admitted root')
		const terminal = terminals.watch(second.value.id)
		callbacks[0]?.()
		expectTerminalPair(await terminal, { status: 'success', value: 'later' })
		expect(effects).toEqual(['later'])
		const afterRetry = await store.getCallWithRounds(first.value.id)
		expect(afterRetry?.call.prepared).toBeUndefined()
		expect(afterRetry?.call.settled).toBeUndefined()
		expect(afterRetry?.rounds[0]?.settled).toBeUndefined()
	} finally {
		store.saveCallPrepared = originalSave
		engineResponsibility(engine).stopConsumers()
		try {
			await consumer
		} finally {
			terminals.restore()
		}
	}
})

it.each([1, 2, 3])('keeps same-Engine consumers competing for one root (%i)', async () => {
	const store = new InMemoryStore()
	const consumerContext = new AsyncLocalStorage<string>()
	const bothDiscovered = deferred()
	const releaseDiscovery = deferred()
	const loserScannedEmpty = deferred()
	const otherEmptyAttemptReached = deferred<{ outcome: Promise<Observed<unknown>> }>()
	const initialAttemptReady = new Map<string, ReturnType<typeof deferred<{ outcome: Promise<Observed<unknown>> }>>>()
	initialAttemptReady.set('consumer-1', deferred<{ outcome: Promise<Observed<unknown>> }>())
	initialAttemptReady.set('consumer-2', deferred<{ outcome: Promise<Observed<unknown>> }>())
	const attemptCounts = new Map<string, number>()
	const claimStaged = deferred()
	const releaseClaimCommit = deferred()
	const firstLoadStarted = deferred()
	const releaseFirstLoad = deferred()
	const firstRunStarted = deferred()
	const releaseFirstRun = deferred()
	const winnerSecondDiscovery = deferred()
	const releaseWinnerSecondDiscovery = deferred()
	const secondRootAcquired = deferred()
	const releaseSecondClaimCommit = deferred()
	const secondRootLoadStarted = deferred()
	const secondRootRunStarted = deferred()
	const releaseSecondRun = deferred()
	const secondRootAttemptReady = deferred<{ outcome: Promise<Observed<unknown>> }>()
	const secondRootAttemptActive = deferred<{ outcome: Promise<Observed<unknown>> }>()
	const winnerSecondAttemptReady = deferred<{ outcome: Promise<Observed<unknown>> }>()
	const otherSecondAttemptReady = deferred<{ outcome: Promise<Observed<unknown>> }>()
	const otherSecondDiscovery = deferred<{ outcome: Promise<Observed<unknown>> }>()
	const subscriptions = new Map<string, () => void>()
	const candidateByConsumer = new Map<string, string>()
	const activeAttemptOutcomes = new Map<string, Promise<Observed<unknown>>>()
	const attemptsByConsumer = new Map<string, Promise<Observed<unknown>>[]>()
	const consumerAttemptFailures = new Map([
		['consumer-1', deferred<Observed<unknown>>()],
		['consumer-2', deferred<Observed<unknown>>()],
	])
	const allAttempts = new Set<Promise<unknown>>()
	const discoveries: Array<{ consumer: string | undefined; callId: string }> = []
	const acquisitions: Array<{ consumer: string | undefined; callId: string; acquired: boolean }> = []
	const resolverLoads: Array<{ consumer: string | undefined; callId: string | undefined; version: string }> = []
	const effects: Array<{ consumer: string | undefined; input: string }> = []
	let discoveryCount = 0
	let discoveryOpen = true
	let winner: string | undefined
	let otherConsumer: string | undefined
	let secondCallId: string | undefined
	let claimHeld = false
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: async (context) => {
			const input = context.getInput()
			effects.push({ consumer: consumerContext.getStore(), input })
			if (input === 'first') {
				firstRunStarted.resolve()
				await releaseFirstRun.promise
			} else if (input === 'second' && consumerContext.getStore() === otherConsumer) {
				secondRootRunStarted.resolve()
				await releaseSecondRun.promise
			}
			return { status: 'success', value: context.getInput() }
		},
	})
	const resolver = createResolver(node)
	const actualLoad = resolver.load.bind(resolver)
	let firstCallId = ''
	const engine = createEngine(store, resolver, undefined, undefined, (signal) => {
		const consumer = consumerContext.getStore()
		if (consumer) subscriptions.set(consumer, signal)
		return Promise.resolve(() => {})
	})
	const runtime = engineResponsibility(engine)
	const originalEnter = runtime.enterClaimedWork.bind(runtime)
	runtime.enterClaimedWork = (operation, onClose) => {
		const attempt = originalEnter(operation, onClose)
		const consumer = consumerContext.getStore()
		if (consumer) {
			const outcome = observe(attempt)
			activeAttemptOutcomes.set(consumer, outcome)
			void outcome.then((result) => {
				if (
					result.status === 'rejected' ||
					(typeof result.value === 'object' &&
						result.value !== null &&
						'ok' in result.value &&
						result.value.ok === false)
				)
					consumerAttemptFailures.get(consumer)?.resolve(result)
			})
			const attempts = attemptsByConsumer.get(consumer) ?? []
			attempts.push(outcome)
			attemptsByConsumer.set(consumer, attempts)
			const count = (attemptCounts.get(consumer) ?? 0) + 1
			attemptCounts.set(consumer, count)
			if (count === 1) initialAttemptReady.get(consumer)?.resolve({ outcome })
			if (count === 2 && consumer === otherConsumer && candidateByConsumer.get(consumer) === undefined)
				otherEmptyAttemptReached.resolve({ outcome })
			if (count === 2 && consumer === otherConsumer) otherSecondAttemptReady.resolve({ outcome })
			if (count === 2 && consumer === winner) winnerSecondAttemptReady.resolve({ outcome })
			void outcome.then(() => {
				if (activeAttemptOutcomes.get(consumer) === outcome) activeAttemptOutcomes.delete(consumer)
			})
		}
		allAttempts.add(attempt)
		return attempt
	}
	resolver.load = async (reference) => {
		const consumer = consumerContext.getStore()
		const callId = consumer ? candidateByConsumer.get(consumer) : undefined
		resolverLoads.push({ consumer, callId, version: reference.version })
		if (callId === firstCallId && consumer === winner) {
			firstLoadStarted.resolve()
			await releaseFirstLoad.promise
		}
		if (secondCallId !== undefined && callId === secondCallId && consumer === otherConsumer)
			secondRootLoadStarted.resolve()
		const loaded = await actualLoad(reference)
		return loaded
	}
	const first = await createEngine(store, createResolver(node)).admit({ node: rootReference, input: 'first' })
	if (!first.ok) throw new Error('Expected first admitted root')
	const terminals = watchTerminalCommits(store)
	const firstTerminal = terminals.watch(first.value.id)
	firstCallId = first.value.id
	const originalScan = store.getQueuedRound
	const originalClaim = store.saveRoundClaimed
	store.getQueuedRound = async () => {
		const candidate = await originalScan()
		const consumer = consumerContext.getStore()
		if (consumer === undefined) return candidate
		if (candidate === null && winner !== undefined && consumer !== winner && secondCallId === undefined) {
			const attempt = activeAttemptOutcomes.get(consumer)
			if (attempt) otherEmptyAttemptReached.resolve({ outcome: attempt })
			loserScannedEmpty.resolve()
			return candidate
		}
		if (candidate === null) return candidate
		candidateByConsumer.set(consumer, candidate.callId)
		if (discoveryOpen && candidate.callId === first.value.id && candidate.order === 0) {
			discoveryCount += 1
			discoveries.push({ consumer: consumerContext.getStore(), callId: candidate.callId })
			if (discoveryCount === 2) bothDiscovered.resolve()
			await releaseDiscovery.promise
			return candidate
		}
		if (candidate.callId !== secondCallId) return candidate
		if (consumer === otherConsumer) {
			const attempt = activeAttemptOutcomes.get(consumer)
			if (!attempt) throw new Error('Expected the other consumer attempt at Store scan')
			otherSecondDiscovery.resolve({ outcome: attempt })
			secondRootAttemptReady.resolve({ outcome: attempt })
			secondRootAttemptActive.resolve({ outcome: attempt })
		}
		if (consumer === winner) {
			winnerSecondDiscovery.resolve()
			await releaseWinnerSecondDiscovery.promise
		}
		return candidate
	}
	store.saveRoundClaimed = async (...args) => {
		const originalAcquire = originalClaim(...args)
		return originalAcquire.then(async (acquired) => {
			const consumer = consumerContext.getStore()
			acquisitions.push({ consumer, callId: args[0], acquired })
			if (acquired && !claimHeld) {
				claimHeld = true
				winner = consumer
				claimStaged.resolve()
				await releaseClaimCommit.promise
			}
			if (acquired && args[0] === secondCallId && consumer === otherConsumer) {
				secondRootAcquired.resolve()
				await releaseSecondClaimCommit.promise
			}
			return acquired
		})
	}
	const firstConsumer = consumerContext.run('consumer-1', () => createConsumerTest(engine).run())
	const secondConsumer = consumerContext.run('consumer-2', () => createConsumerTest(engine).run())
	const firstConsumerOutcome = observe(firstConsumer)
	const secondConsumerOutcome = observe(secondConsumer)
	const waitForConsumerStage = <Value>(
		stage: Promise<Value>,
		...outcomes: Promise<Observed<unknown>>[]
	): Promise<Value> =>
		waitForStage(
			stage,
			firstConsumerOutcome,
			secondConsumerOutcome,
			...consumerAttemptFailures.values().map(({ promise }) => promise),
			...outcomes,
		)
	let secondTerminal: ReturnType<typeof terminals.watch> | undefined
	try {
		const initialAttempts = await waitForConsumerStage(
			Promise.all([...initialAttemptReady.values()].map(({ promise }) => promise)),
		)
		const initialAttemptOutcomes = initialAttempts.map(({ outcome }) => outcome)
		await waitForConsumerStage(bothDiscovered.promise, ...initialAttemptOutcomes)
		expect(discoveryCount).toBe(2)
		expect(discoveries).toHaveLength(2)
		expect(new Set(discoveries.map(({ consumer }) => consumer))).toEqual(new Set(['consumer-1', 'consumer-2']))
		discoveryOpen = false
		releaseDiscovery.resolve()
		await waitForConsumerStage(claimStaged.promise, ...initialAttemptOutcomes)
		if (!winner) throw new Error('Expected a same-Engine claim winner')
		otherConsumer = winner === 'consumer-1' ? 'consumer-2' : 'consumer-1'
		expect(acquisitions).toEqual([{ consumer: winner, callId: first.value.id, acquired: true }])
		expect(resolverLoads).toEqual([])
		expect(effects).toEqual([])
		releaseClaimCommit.resolve()
		const winnerFirstAttempt = (await waitForConsumerStage(initialAttemptReady.get(winner)!.promise)).outcome
		await waitForConsumerStage(firstLoadStarted.promise, winnerFirstAttempt)
		expect(resolverLoads).toEqual([{ consumer: winner, callId: first.value.id, version: 'v1' }])
		expect((await store.getCallWithRounds(first.value.id))?.rounds[0]?.claimed?.token).toEqual(expect.any(String))
		const otherFirstOutcome = (
			await waitForConsumerStage(
				otherEmptyAttemptReached.promise,
				initialAttemptOutcomes[0]!,
				initialAttemptOutcomes[1]!,
			)
		).outcome
		const observedOtherFirst = await otherFirstOutcome
		expect(observedOtherFirst).toMatchObject({
			status: 'fulfilled',
			value: { ok: true, value: { status: 'empty' } },
		})
		await waitForConsumerStage(loserScannedEmpty.promise)
		await vi.waitFor(() => {
			const states = [...engineResponsibility(engine).consumers]
			expect(states.filter((state) => state.attempt instanceof Promise)).toHaveLength(1)
			expect(states.filter((state) => state.waiting)).toHaveLength(1)
		})
		const consumerStates = [...engineResponsibility(engine).consumers]
		const busyState = consumerStates.find((state) => state.attempt instanceof Promise)
		if (!busyState?.attempt) throw new Error('Expected one actual consume attempt held at Source.load')
		const busyAttempt = busyState.attempt
		const busyOutcome = activeAttemptOutcomes.get(winner)
		if (!busyOutcome) throw new Error('Expected an observed busy-winner attempt')
		const second = await createEngine(store, createResolver(node)).admit({ node: rootReference, input: 'second' })
		if (!second.ok) throw new Error('Expected second admitted root')
		const secondId = second.value.id
		secondCallId = secondId
		secondTerminal = terminals.watch(second.value.id)
		const winnerSignal = subscriptions.get(winner)
		if (!winnerSignal) throw new Error('Expected the winning consumer subscription')
		const winnerGeneration = busyState.wakeGeneration
		winnerSignal()
		expect(busyState.wakeGeneration).toBe(winnerGeneration + 1)
		expect(busyState.attempt).toBe(busyAttempt)
		expect(resolverLoads).toEqual([{ consumer: winner, callId: first.value.id, version: 'v1' }])
		expect(effects).toEqual([])
		expect(acquisitions).toEqual([{ consumer: winner, callId: first.value.id, acquired: true }])
		expect((await store.getCallWithRounds(second.value.id))?.rounds[0]?.claimed).toBeUndefined()
		releaseFirstLoad.resolve()
		const currentWinnerAttempt = activeAttemptOutcomes.get(winner)
		if (!currentWinnerAttempt) throw new Error('Expected winner attempt while authored work is held')
		await waitForConsumerStage(firstRunStarted.promise, currentWinnerAttempt)

		expect(resolverLoads).toEqual([{ consumer: winner, callId: first.value.id, version: 'v1' }])
		expect(acquisitions).toEqual([{ consumer: winner, callId: first.value.id, acquired: true }])
		expect((await store.getCallWithRounds(secondId))?.rounds[0]?.claimed).toBeUndefined()
		expect(effects).toEqual([{ consumer: winner, input: 'first' }])
		expect(busyState.attempt).toBe(busyAttempt)
		expect((await store.getCallWithRounds(secondId))?.rounds[0]?.claimed).toBeUndefined()
		const runBusyGeneration = busyState.wakeGeneration
		winnerSignal()
		expect(busyState.wakeGeneration).toBe(runBusyGeneration + 1)
		expect(busyState.attempt).toBe(busyAttempt)
		expect(acquisitions).toEqual([{ consumer: winner, callId: first.value.id, acquired: true }])
		expect(resolverLoads).toEqual([{ consumer: winner, callId: first.value.id, version: 'v1' }])
		expect((await store.getCallWithRounds(secondId))?.rounds[0]?.claimed).toBeUndefined()
		releaseFirstRun.resolve()
		const firstSnapshot = await waitForConsumerStage(firstTerminal, busyOutcome)
		expectTerminalPair(firstSnapshot, { status: 'success', value: 'first' })
		const otherSignal = subscriptions.get(otherConsumer)
		if (!otherSignal) throw new Error('Expected the other consumer subscription')
		const winnerSecondAttempt = (await waitForConsumerStage(winnerSecondAttemptReady.promise)).outcome
		await waitForConsumerStage(winnerSecondDiscovery.promise, winnerSecondAttempt)
		otherSignal()
		await waitForConsumerStage(otherSecondDiscovery.promise, winnerSecondAttempt)
		const secondAttemptOutcome = (await waitForConsumerStage(otherSecondAttemptReady.promise)).outcome
		await waitForConsumerStage(secondRootAttemptReady.promise, secondAttemptOutcome)
		await waitForConsumerStage(secondRootAcquired.promise, secondAttemptOutcome)
		releaseSecondClaimCommit.resolve()
		const currentOtherAttempt = (await waitForConsumerStage(secondRootAttemptActive.promise)).outcome
		expect(currentOtherAttempt).toBe(secondAttemptOutcome)
		await waitForConsumerStage(secondRootLoadStarted.promise, currentOtherAttempt)
		await waitForConsumerStage(secondRootRunStarted.promise, currentOtherAttempt)
		releaseWinnerSecondDiscovery.resolve()
		releaseSecondRun.resolve()
		const secondSnapshot = await waitForConsumerStage(secondTerminal, currentOtherAttempt)
		expectTerminalPair(firstSnapshot, { status: 'success', value: 'first' })
		expectTerminalPair(secondSnapshot, { status: 'success', value: 'second' })
		expect(effects).toEqual([
			{ consumer: winner, input: 'first' },
			{ consumer: otherConsumer, input: 'second' },
		])
		expect(resolverLoads).toEqual([
			{ consumer: winner, callId: first.value.id, version: 'v1' },
			{ consumer: otherConsumer, callId: secondId, version: 'v1' },
		])
		expect(acquisitions).toEqual([
			{ consumer: winner, callId: first.value.id, acquired: true },
			{ consumer: otherConsumer, callId: secondId, acquired: true },
		])
		const [firstReadback, secondReadback] = await Promise.all([firstTerminal, secondTerminal])
		expectTerminalPair(firstReadback, { status: 'success', value: 'first' })
		expectTerminalPair(secondReadback, { status: 'success', value: 'second' })
	} finally {
		try {
			discoveryOpen = false
			releaseDiscovery.resolve()
			releaseClaimCommit.resolve()
			releaseFirstLoad.resolve()
			releaseFirstRun.resolve()
			releaseSecondClaimCommit.resolve()
			releaseWinnerSecondDiscovery.resolve()
			releaseSecondRun.resolve()
			engineResponsibility(engine).stopConsumers()
		} finally {
			try {
				await Promise.allSettled([...allAttempts, firstConsumer, secondConsumer])
			} finally {
				store.getQueuedRound = originalScan
				store.saveRoundClaimed = originalClaim
				resolver.load = actualLoad
				runtime.enterClaimedWork = originalEnter
				terminals.restore()
				consumerContext.disable()
			}
		}
	}
})

it('delays subscription retry until timed scan and handles the next root after committed idle scan', async () => {
	vi.useFakeTimers()
	const store = new InMemoryStore()
	const firstEmptyScan = deferred()
	const releaseFirstScan = deferred()
	const idleAfterTerminal = deferred()
	const releaseIdleScan = deferred()
	const effects: string[] = []
	let subscribeAttempts = 0
	let scans = 0
	let firstRootId = ''
	let callback: (() => void) | undefined
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: (context) => {
			effects.push(context.getInput())
			return { status: 'success', value: context.getInput() }
		},
	})
	const engine = createEngine(store, createResolver(node), undefined, undefined, (signal) => {
		subscribeAttempts += 1
		if (subscribeAttempts === 1) throw new Error('typed subscription establishment failure')
		callback = signal
		return Promise.resolve(() => {})
	})
	const originalScan = store.getQueuedRound
	store.getQueuedRound = async () => {
		const candidate = await originalScan()
		scans += 1
		if (scans === 1 && candidate === null) {
			firstEmptyScan.resolve()
			await releaseFirstScan.promise
		}
		if (firstRootId && candidate === null && (await store.getCall(firstRootId))?.settled) {
			idleAfterTerminal.resolve()
			await releaseIdleScan.promise
		}
		return candidate
	}
	const terminals = watchTerminalCommits(store)
	const consumer = createConsumerTest(engine).run()
	try {
		await firstEmptyScan.promise
		releaseFirstScan.resolve()
		await yieldTurn()
		expect(subscribeAttempts).toBe(1)
		expect(scans).toBe(1)
		expect([...engineResponsibility(engine).consumers][0]?.waiting).toBe(true)
		const first = await createEngine(store, createResolver(node)).admit({ node: rootReference, input: 'timed' })
		if (!first.ok) throw new Error('Expected first admitted root without a notification')
		firstRootId = first.value.id
		const firstTerminal = terminals.watch(first.value.id)
		await vi.advanceTimersByTimeAsync(999)
		expect(subscribeAttempts).toBe(1)
		expect(scans).toBe(1)
		await vi.advanceTimersByTimeAsync(1)
		expectTerminalPair(await firstTerminal, { status: 'success', value: 'timed' })
		expect(subscribeAttempts).toBe(2)
		await idleAfterTerminal.promise
		const second = await createEngine(store, createResolver(node)).admit({
			node: rootReference,
			input: 'after-idle',
		})
		if (!second.ok) throw new Error('Expected second admitted root after terminal idle scan')
		const secondTerminal = terminals.watch(second.value.id)
		callback?.()
		releaseIdleScan.resolve()
		expectTerminalPair(await secondTerminal, { status: 'success', value: 'after-idle' })
		expect(effects).toEqual(['timed', 'after-idle'])
		expect(subscribeAttempts).toBe(2)
	} finally {
		releaseFirstScan.resolve()
		releaseIdleScan.resolve()
		engineResponsibility(engine).stopConsumers()
		try {
			await consumer
		} finally {
			store.getQueuedRound = originalScan
			terminals.restore()
			vi.useRealTimers()
		}
	}
})

it('commits a prepare failure before claim release and drains a queued real heartbeat without false failure', async () => {
	vi.useFakeTimers()
	const store = new InMemoryStore()
	const active = deferred()
	const terminalStaged = deferred()
	const releaseTerminal = deferred()
	let heartbeatWrites = 0
	const node = Node.from({
		input: s.string(),
		output: s.string(),
		run: () => ({ status: 'success', value: 'unused' }),
	})
	const engine = createEngine(store, createResolver(node), undefined, { intervalMs: 10, timeoutMs: 1_000 }, () => {
		active.resolve()
		return Promise.resolve(() => {})
	})
	const admission = await engine.admit({ node: rootReference, input: 42 })
	if (!admission.ok) throw new Error('Expected invalid-input admission')
	const originalSettled = store.saveCallSettled
	const originalHeartbeat = store.saveRoundHeartbeat
	store.saveCallSettled = async (...args) => {
		await originalSettled(...args)
		terminalStaged.resolve()
		await releaseTerminal.promise
	}
	store.saveRoundHeartbeat = async (...args) => {
		heartbeatWrites += 1
		return originalHeartbeat(...args)
	}
	const terminals = watchTerminalCommits(store)
	const terminal = terminals.watch(admission.value.id)
	const consumer = createConsumerTest(engine).run()
	try {
		await active.promise
		await terminalStaged.promise
		await vi.advanceTimersByTimeAsync(10)
		expect(heartbeatWrites).toBe(0)
		releaseTerminal.resolve()
		expectTerminalPair(await terminal, {
			status: 'failure',
			error: { code: 'validation', boundary: 'input', errors: [{ path: [], messages: ['Must be a string'] }] },
		})
		await vi.waitFor(() => expect([...engineResponsibility(engine).consumers][0]?.waiting).toBe(true))
		expect(heartbeatWrites).toBe(0)
		expect([...engineResponsibility(engine).consumers]).toHaveLength(1)
	} finally {
		releaseTerminal.resolve()
		engineResponsibility(engine).stopConsumers()
		try {
			await consumer
		} finally {
			store.saveCallSettled = originalSettled
			store.saveRoundHeartbeat = originalHeartbeat
			terminals.restore()
			vi.useRealTimers()
		}
	}
})
