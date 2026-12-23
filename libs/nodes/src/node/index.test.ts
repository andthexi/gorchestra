import { v } from 'valleyed'

import { Node } from './index.js'
import type {
	ExecutionContext,
	RawNodeOutcome,
	SettledNodeOutcome,
	SettlementContext,
	TerminalNodeOutcome,
} from './types.js'

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('preserves Pipe defaults and custom rejection across prepare and settle', () => {
		const defaultedInput = v.defaults(
			v.string().pipe((value) => value.trim()),
			' fallback ',
		)
		const defaultedNode = Node.from({
			input: defaultedInput,
			output: v.string(),
			run: (context) => ({ status: 'success', value: context.getInput() }),
		})
		expect(defaultedNode.prepare({ getInput: () => undefined })).toEqual({ status: 'success', input: 'fallback' })
		expect(defaultedNode.prepare({ getInput: () => '  explicit  ' })).toEqual({
			status: 'success',
			input: 'explicit',
		})

		let businessEffects = 0
		const customInputNode = Node.from({
			input: v.custom<string>((value) => value === 'accepted', 'Expected accepted input.'),
			output: v.custom<string>((value) => value !== 'rejected', 'Expected accepted output.'),
			run: () => {
				businessEffects += 1
				return { status: 'success', value: 'accepted' }
			},
		})
		const rejectedInput = customInputNode.prepare({ getInput: () => 'rejected' })
		expect(rejectedInput).toEqual({
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'input',
				issues: [{ message: 'Expected accepted input.' }],
			},
		})
		expect(businessEffects).toBe(0)
		expect(customInputNode.settle({ getOutput: () => ({ status: 'success', value: 'rejected' }) })).toEqual({
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'output',
				issues: [{ message: 'Expected accepted output.' }],
			},
		})
	})

	it('rejects custom invalid default data without invoking Node behavior', () => {
		let businessEffects = 0
		const defaultedInput = v.defaults(
			v.custom<string>((value) => value === 'accepted', 'Expected accepted input.'),
			'rejected',
		)
		const node = Node.from({
			input: defaultedInput,
			output: v.string(),
			run: () => {
				businessEffects += 1
				return { status: 'success', value: 'unused' }
			},
		})
		expect(node.prepare({ getInput: () => undefined })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'input', issues: [{ message: 'Expected accepted input.' }] },
		})
		expect(businessEffects).toBe(0)
	})

	it('validates declared input even when the source value is undefined', () => {
		let businessEffects = 0
		const node = Node.from({
			input: v.string(),
			output: v.undefined(),
			run: () => {
				businessEffects += 1
				return { status: 'success', value: undefined }
			},
		})
		expect(node.prepare({ getInput: () => undefined })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'input', issues: [{ message: 'is not a string' }] },
		})
		expect(businessEffects).toBe(0)
	})
	it('prepares, executes and settles Node phases without repeating authored behavior', async () => {
		let businessEffects = 0
		const output = v.string().pipe(Number)
		const node = Node.from({
			input: v.string().pipe((text) => text.length),
			output,
			run: (context) => {
				businessEffects += 1
				return { status: 'success', value: context.getInput().toFixed() }
			},
		})

		expect(businessEffects).toBe(0)
		const prepared = node.prepare({ getInput: () => 'four' })
		expect(prepared).toEqual({ status: 'success', input: 4 })
		if (
			typeof prepared !== 'object' ||
			prepared === null ||
			!('status' in prepared) ||
			prepared.status !== 'success' ||
			!('input' in prepared) ||
			typeof prepared.input !== 'number'
		) {
			throw new Error('Expected successful preparation')
		}

		const pending = node.execute({
			getInput: () => prepared.input,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		})
		expect(pending).toBeInstanceOf(Promise)
		const raw: RawNodeOutcome<typeof output, undefined, undefined> = await pending
		expect(raw).toEqual({ status: 'success', value: '4' })
		expect(businessEffects).toBe(1)

		const settlementContext: SettlementContext = { getOutput: () => raw }
		const processed: SettledNodeOutcome<typeof output, undefined, undefined> = node.settle(settlementContext)
		const terminal: TerminalNodeOutcome<typeof output, undefined> = processed
		expect(processed).toEqual({ status: 'success', value: 4 })
		expect(terminal).toEqual({ status: 'success', value: 4 })
		expect(node.settle({ getOutput: () => raw })).toEqual({ status: 'success', value: 4 })
		expect(businessEffects).toBe(1)
	})

	it('settles declared domain errors and authored failure outcomes', async () => {
		const errorNode = Node.from({
			output: v.undefined(),
			error: v.string().pipe((message) => message.toUpperCase()),
			run: () => ({ status: 'error', error: 'bad input' }),
		})
		const rawError = await errorNode.execute({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		})
		expect(rawError).toEqual({ status: 'error', error: 'bad input' })
		expect(errorNode.settle({ getOutput: () => rawError })).toEqual({ status: 'error', error: 'BAD INPUT' })

		const failureNode = Node.from({
			output: v.undefined(),
			run: () => ({ status: 'failure', error: { code: 'interrupted' } }),
		})
		const rawFailure = await failureNode.execute({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		})
		expect(rawFailure).toEqual({ status: 'failure', error: { code: 'interrupted' } })
		expect(failureNode.settle({ getOutput: () => rawFailure })).toEqual(rawFailure)
	})

	it('retains declared error Pipe issues and settles the granular shared failure variants', async () => {
		const errorNode = Node.from({
			output: v.undefined(),
			error: v.custom<string>((value) => value === 'accepted', 'Expected accepted error.'),
			run: () => ({ status: 'error', error: 'rejected' }),
		})
		const rawError = await errorNode.execute({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		})
		expect(errorNode.settle({ getOutput: () => rawError })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'error', issues: [{ message: 'Expected accepted error.' }] },
		})

		const node = Node.from({ output: v.undefined(), run: () => ({ status: 'success', value: undefined }) })
		const failures = [
			{ code: 'validation', boundary: 'input', issues: [{ path: 'child', message: 'is not a string' }] },
			{ code: 'execution', phase: 'prepare' },
			{ code: 'child-duplicate', keys: ['first', 'first'] },
			{
				code: 'child-resolution',
				failures: [
					{
						key: 'child',
						node: { source: 'catalog', package: 'pkg', node: 'entry' },
						cause: { code: 'validation', messages: [{ path: 'package', message: 'is not a string' }] },
					},
				],
			},
			{
				code: 'resolution',
				node: { source: 'catalog', package: 'pkg', node: 'entry', version: '1.0.0' },
				cause: { code: 'acquisition', message: 'Package load failed' },
			},
			{ code: 'interrupted' },
		]
		for (const error of failures) {
			const outcome = { status: 'failure', error }
			expect(node.settle({ getOutput: () => outcome })).toEqual(outcome)
		}

		for (const error of [
			{ code: 'execution', phase: 'unknown' },
			{ code: 'child-duplicate', keys: [1] },
			{ code: 'child-resolution', failures: [{ key: 'child', node: {}, cause: { code: 'unknown' } }] },
			{ code: 'resolution', node: { source: 'catalog' }, cause: { code: 'not-found', target: 'source' } },
			{ code: 'interrupted', extra: true },
		]) {
			expect(node.settle({ getOutput: () => ({ status: 'failure', error }) })).toEqual({
				status: 'failure',
				error: { code: 'execution', phase: 'settle' },
			})
		}
	})

	it('executes and settles wait, schedule and call pauses with raw and transformed continuation', async () => {
		let continuationTransforms = 0
		const continuation = v.string().pipe((value: string) => {
			continuationTransforms += 1
			return value.length
		})
		const authoredSchedule = {
			status: 'pause',
			continuation: 'resume',
			pause: { type: 'schedule', duration: 250 },
		} as const
		const scheduleNode = Node.from({
			output: v.undefined(),
			continuation,
			run: () => authoredSchedule,
		})
		const context = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' as const }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		const rawWait = await scheduleNode.execute(context)
		expect(rawWait).toBe(authoredSchedule)
		continuationTransforms = 0
		expect(scheduleNode.settle({ getOutput: () => rawWait })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'schedule', duration: 250 },
		})
		expect(continuationTransforms).toBe(1)

		const authoredWait = { status: 'pause', continuation: 'resume', pause: { type: 'wait' } } as const
		const waitingNode = Node.from({ output: v.undefined(), continuation, run: () => authoredWait })
		const rawWaitPause = await waitingNode.execute(context)
		expect(rawWaitPause).toBe(authoredWait)
		expect(waitingNode.settle({ getOutput: () => rawWaitPause })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'wait' },
		})

		const request = { node: { source: 'catalog', package: 'pkg', node: 'entry' } }
		const authoredCall = {
			status: 'pause',
			continuation: 'resume',
			pause: { type: 'call', children: { child: request } },
		} as const
		const callingNode = Node.from({
			output: v.undefined(),
			continuation,
			run: () => authoredCall,
		})
		const rawCall = await callingNode.execute(context)
		expect(rawCall).toBe(authoredCall)
		continuationTransforms = 0
		expect(callingNode.settle({ getOutput: () => rawCall })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'call', children: { child: request } },
		})
		expect(continuationTransforms).toBe(1)
	})

	it('validates schedule pauses with one transformed continuation', async () => {
		let continuationTransforms = 0
		const scheduleContinuation = v.string().pipe((value: string) => {
			continuationTransforms += 1
			return value.length
		})
		const scheduledOutcome = {
			status: 'pause',
			continuation: 'resume',
			pause: { type: 'schedule', duration: 250 },
		} as const
		const scheduleNode = Node.from({
			output: v.undefined(),
			continuation: scheduleContinuation,
			run: () => scheduledOutcome,
		})
		const scheduleContext: ExecutionContext<undefined, typeof scheduleContinuation> = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		const rawSchedule = await scheduleNode.execute(scheduleContext)
		expect(rawSchedule).toBe(scheduledOutcome)
		expect(scheduleNode.settle({ getOutput: () => rawSchedule })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'schedule', duration: 250 },
		})
		expect(continuationTransforms).toBe(1)
	})

	it('validates untimed wait pauses with transformed continuation', async () => {
		let continuationTransforms = 0
		const waitContinuation = v.string().pipe((value: string) => {
			continuationTransforms += 1
			return value.length
		})
		const waitOutcome = { status: 'pause', continuation: 'resume', pause: { type: 'wait' } } as const
		const waitingNode = Node.from({
			output: v.undefined(),
			continuation: waitContinuation,
			run: () => waitOutcome,
		})
		const waitContext: ExecutionContext<undefined, typeof waitContinuation> = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		const rawWait = await waitingNode.execute(waitContext)
		expect(rawWait).toBe(waitOutcome)
		expect(waitingNode.settle({ getOutput: () => rawWait })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'wait' },
		})
		expect(continuationTransforms).toBe(1)
	})

	it('validates invalid schedules and continuation data', () => {
		const scheduleNode = Node.from({
			output: v.undefined(),
			continuation: v.string().pipe((value) => value.length),
			run: () => ({ status: 'success', value: undefined }),
		})
		for (const invalidSchedule of [
			{ status: 'pause', continuation: 'resume', pause: { type: 'schedule', duration: 0 } },
			{
				status: 'pause',
				continuation: 'resume',
				pause: { type: 'schedule', duration: Number.POSITIVE_INFINITY },
			},
			{ status: 'pause', continuation: 'resume', pause: { type: 'schedule', duration: 'soon' } },
		]) {
			expect(scheduleNode.settle({ getOutput: () => invalidSchedule })).toEqual({
				status: 'failure',
				error: { code: 'execution', phase: 'settle' },
			})
		}
		expect(
			scheduleNode.settle({
				getOutput: () => ({ status: 'pause', continuation: 42, pause: { type: 'wait' } }),
			}),
		).toEqual({
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'continuation',
				issues: [{ message: 'is not a string' }],
			},
		})

		const withoutContinuation = Node.from({
			output: v.undefined(),
			run: () => ({ status: 'success', value: undefined }),
		})
		expect(
			withoutContinuation.settle({
				getOutput: () => ({ status: 'pause', continuation: null, pause: { type: 'wait' } }),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		const withoutError = Node.from({ output: v.undefined(), run: () => ({ status: 'success', value: undefined }) })
		expect(withoutError.settle({ getOutput: () => ({ status: 'error', error: undefined }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
	})
	it('requires payload properties even when their Pipe accepts undefined', () => {
		const instance = Node.from({ output: v.undefined(), run: () => ({ status: 'success', value: undefined }) })
		expect(instance).toBeInstanceOf(Node)
		expect(Node).toHaveProperty('from')
		const node = Node.from({
			output: v.undefined(),
			error: v.undefined(),
			continuation: v.undefined(),
			run: () => ({ status: 'success', value: undefined }),
		})
		expect(node.settle({ getOutput: () => ({ status: 'success', value: undefined }) })).toEqual({
			status: 'success',
			value: undefined,
		})
		expect(node.settle({ getOutput: () => ({ status: 'success' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(node.settle({ getOutput: () => ({ status: 'error', error: undefined }) })).toEqual({
			status: 'error',
			error: undefined,
		})
		expect(node.settle({ getOutput: () => ({ status: 'error' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(
			node.settle({
				getOutput: () => ({ status: 'pause', continuation: undefined, pause: { type: 'wait' } }),
			}),
		).toEqual({ status: 'pause', continuation: undefined, pause: { type: 'wait' } })
		expect(node.settle({ getOutput: () => ({ status: 'pause', pause: { type: 'wait' } }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(node.settle({ getOutput: () => ({ status: 'failure' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(
			node.settle({
				getOutput: () => ({
					status: 'failure',
					error: { code: 'execution', phase: 'execute' },
					extra: true,
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(node.settle({ getOutput: () => ({ status: 'success', value: 'four', extra: true }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(node.settle({ getOutput: () => ({ status: 'error', error: undefined, extra: true }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(
			node.settle({
				getOutput: () => ({
					status: 'pause',
					continuation: undefined,
					pause: { type: 'wait' },
					extra: true,
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(
			node.settle({
				getOutput: () => ({
					status: 'failure',
					error: { code: 'execution', message: 'x', unexpected: true },
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
		expect(
			node.settle({
				getOutput: () => ({
					status: 'failure',
					error: {
						code: 'validation',
						boundary: 'output',
						issues: [],
						extra: true,
					},
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
	})

	it('rejects invalid child keys and request shapes while accepting explicit undefined input', () => {
		const node = Node.from({
			output: v.undefined(),
			continuation: v.null(),
			run: () => ({ status: 'success', value: undefined }),
		})
		const request = { node: { source: ' catalog ', package: 'pkg', node: 'entry' }, input: { value: 1 } }
		const outcome = {
			status: 'pause',
			continuation: null,
			pause: { type: 'call', children: { ' child ': request } },
		}

		expect(node.settle({ getOutput: () => outcome })).toEqual({
			status: 'pause',
			continuation: null,
			pause: { type: 'call', children: { ' child ': request } },
		})
		expect(
			node.settle({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: { type: 'call', children: {} },
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})

		expect(
			node.settle({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: { type: 'call', children: { child: { node: request.node, input: undefined } } },
				}),
			}),
		).toEqual({
			status: 'pause',
			continuation: null,
			pause: { type: 'call', children: { child: { node: request.node, input: undefined } } },
		})

		const invalidChildren: unknown[] = [
			{},
			[],
			new Map([['child', request]]),
			{ ' ': request },
			{ child: { node: { source: 'catalog', package: 'pkg', node: 'entry' }, extra: true } },
			{
				child: {
					node: { source: 'catalog', package: 'pkg', node: 'entry', selector: 'latest', unknown: true },
				},
			},
		]
		expect(
			node.settle({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: {
						type: 'call',
						children: Object.defineProperty({}, 'child', { enumerable: true, get: () => request }),
					},
				}),
			}),
		).toEqual({
			status: 'pause',
			continuation: null,
			pause: { type: 'call', children: { child: request } },
		})
		expect(
			node.settle({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: {
						type: 'call',
						children: Object.defineProperty({ child: request }, Symbol('child'), {
							enumerable: true,
							value: request,
						}),
					},
				}),
			}),
		).toEqual({
			status: 'pause',
			continuation: null,
			pause: { type: 'call', children: { child: request } },
		})
		for (const invalidChildRequests of invalidChildren) {
			expect(
				node.settle({
					getOutput: () => ({
						status: 'pause',
						continuation: null,
						pause: { type: 'call', children: invalidChildRequests },
					}),
				}),
			).toEqual({
				status: 'failure',
				error: { code: 'execution', phase: 'settle' },
			})
		}
		expect(
			node.settle({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: {
						type: 'call',
						children: {
							valid: request,
							invalid: { node: { source: 'catalog', package: 'pkg', node: 'entry' }, extra: true },
						},
					},
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})
	})

	it('rejects malformed nested pause envelopes', () => {
		const node = Node.from({
			output: v.undefined(),
			continuation: v.undefined(),
			run: () => ({ status: 'success', value: undefined }),
		})
		const invalidOutcomes: unknown[] = [
			{ status: 'pause', continuation: undefined },
			{ status: 'pause', continuation: undefined, pause: null },
			{ status: 'pause', continuation: undefined, pause: { duration: 1 } },
			{ status: 'pause', continuation: undefined, pause: { type: 'later' } },
			{ status: 'pause', continuation: undefined, pause: { type: 'call' } },
			{ status: 'pause', continuation: undefined, pause: { type: 'schedule', duration: 1, children: {} } },
			{ status: 'pause', continuation: undefined, pause: { type: 'call', children: {}, duration: 1 } },
			{ status: 'pause', continuation: undefined, pause: { type: 'call', children: {}, wait: true } },
			{ status: 'pause', continuation: undefined, pause: { type: 'wait', unexpected: true } },
			{ status: 'pause', continuation: undefined, pause: { type: 'call', children: {} }, children: {} },
		]
		for (const invalidOutcome of invalidOutcomes) {
			const settled = node.settle({ getOutput: () => invalidOutcome })
			if (settled.status !== 'failure') throw new Error('Expected malformed pause rejection')
			expect(settled).toEqual({
				status: 'failure',
				error: { code: 'execution', phase: 'settle' },
			})
		}
	})

	it('rejects invalid continuation before validating child requests', () => {
		let continuationChecks = 0
		const node = Node.from({
			output: v.undefined(),
			continuation: v.custom<string>((value) => {
				continuationChecks += 1
				return value === 'valid'
			}, 'Expected valid continuation.'),
			run: () => ({ status: 'success', value: undefined }),
		})
		const processed = node.settle({
			getOutput: () => ({
				status: 'pause',
				continuation: 'invalid',
				pause: {
					type: 'call',
					get children() {
						throw new Error('Child requests must not be inspected')
					},
				},
			}),
		})
		if (processed.status !== 'failure') throw new Error('Expected invalid continuation rejection')
		expect(processed).toEqual({
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'continuation',
				issues: [{ message: 'Expected valid continuation.' }],
			},
		})
		expect(continuationChecks).toBe(1)
	})

	it('contains phase exceptions and maps malformed authored outcomes safely', async () => {
		const node = Node.from({
			input: v.string(),
			output: v.undefined(),
			run: () => ({ status: 'success', value: undefined }) as const,
		})
		expect(
			node.prepare({
				getInput: () => {
					throw new Error('private preparation detail')
				},
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'prepare' },
		})
		expect(
			node.settle({
				getOutput: () => {
					throw new Error('private processing detail')
				},
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'settle' },
		})

		const throwingNode = Node.from({
			output: v.undefined(),
			run: () => {
				throw new Error('private run detail')
			},
		})
		const context = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' as const }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		expect(await throwingNode.execute(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'execute' },
		})
		const malformed = Node.from({
			output: v.undefined(),
			run: (() => null) as unknown as () => { status: 'success'; value: undefined },
		})
		expect(await malformed.execute(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'execute' },
		})
		const unknownStatus = Node.from({
			output: v.undefined(),
			run: (() => ({ status: 'future' })) as unknown as () => { status: 'success'; value: undefined },
		})
		expect(await unknownStatus.execute(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', phase: 'execute' },
		})
	})

	it('ignores no-input preparation values and resumes from processed continuation without preparing again', async () => {
		let prepares = 0
		const continuation = v.string().pipe(Number)
		const node = Node.from({
			output: v.string().pipe(Number),
			continuation,
			run: (context: ExecutionContext<undefined, typeof continuation>) => {
				const turn = context.getTurn()
				if (turn.type === 'start') return { status: 'pause', continuation: '7', pause: { type: 'wait' } }
				return { status: 'success', value: String(turn.continuation) }
			},
		})
		expect(
			node.prepare({
				getInput: () => {
					prepares += 1
					return 'ignored'
				},
			}),
		).toEqual({ status: 'success' })
		const startTurn = { type: 'start' as const }
		const start = {
			getInput: () => undefined,
			getTurn: () => startTurn,
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		}
		const rawWait = await node.execute(start)
		const processedWait = node.settle({ getOutput: () => rawWait })
		expect(processedWait).toEqual({ status: 'pause', continuation: 7, pause: { type: 'wait' } })
		if (processedWait.status !== 'pause' || processedWait.pause.type !== 'wait')
			throw new Error('Expected processed wait pause')
		const resumed = await node.execute({
			getInput: () => undefined,
			getTurn: () => ({ type: 'resume' as const, continuation: processedWait.continuation }),
			getChildOutcome: () => Promise.resolve({ ok: true as const, value: { status: 'pending' as const } }),
		})
		expect(resumed).toEqual({ status: 'success', value: '7' })
		expect(node.settle({ getOutput: () => resumed })).toEqual({ status: 'success', value: 7 })
		expect(prepares).toBe(0)
	})
}
