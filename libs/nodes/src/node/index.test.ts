import { v } from 'valleyed'

import { Node } from '@gorchestra/nodes'
import type { ExecutionContext } from '@gorchestra/nodes'

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest

	it('preserves Pipe defaults and custom rejection across prepare and process', () => {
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
			error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
		})
		expect(businessEffects).toBe(0)
		expect(customInputNode.process({ getOutput: () => ({ status: 'success', value: 'rejected' }) })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'output', message: 'Node validation failed' },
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
			error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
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
			error: { code: 'validation', boundary: 'input', message: 'Node validation failed' },
		})
		expect(businessEffects).toBe(0)
	})
	it('prepares, runs and processes real Pipes through the public package entry', async () => {
		let businessEffects = 0
		const node = Node.from({
			input: v.string().pipe((text) => text.length),
			output: v.string().pipe(Number),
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

		const pending = node.run({
			getInput: () => prepared.input,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		})
		expect(pending).toBeInstanceOf(Promise)
		const raw = await pending
		expect(raw).toEqual({ status: 'success', value: '4' })
		expect(businessEffects).toBe(1)

		const processed = node.process({ getOutput: () => raw })
		expect(processed).toEqual({ status: 'success', value: 4 })
		expect(node.process({ getOutput: () => raw })).toEqual({ status: 'success', value: 4 })
		expect(businessEffects).toBe(1)
	})

	it('processes declared domain errors and authored Failure outcomes', async () => {
		const errorNode = Node.from({
			output: v.undefined(),
			error: v.string().pipe((message) => message.toUpperCase()),
			run: () => ({ status: 'error', error: 'bad input' }),
		})
		const rawError = await errorNode.run({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		})
		expect(rawError).toEqual({ status: 'error', error: 'bad input' })
		expect(errorNode.process({ getOutput: () => rawError })).toEqual({ status: 'error', error: 'BAD INPUT' })

		const failure = {
			status: 'failure' as const,
			error: { code: 'execution' as const, message: 'Node run failed' },
		}
		const failureNode = Node.from({
			output: v.undefined(),
			run: () => failure,
		})
		const rawFailure = await failureNode.run({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		})
		expect(failureNode.process({ getOutput: () => rawFailure })).toEqual(rawFailure)
	})

	it('runs and processes both unified pause variants with raw and transformed continuation', async () => {
		let continuationTransforms = 0
		const continuation = v.string().pipe((value) => {
			continuationTransforms += 1
			return value.length
		})
		const authoredWait = {
			status: 'pause',
			continuation: 'resume',
			pause: { type: 'wait', duration: 0.25 },
		} as const
		const waitingNode = Node.from({
			output: v.undefined(),
			continuation,
			run: () => authoredWait,
		})
		const context = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' as const }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		}
		const rawWait = await waitingNode.run(context)
		expect(rawWait).toBe(authoredWait)
		continuationTransforms = 0
		expect(waitingNode.process({ getOutput: () => rawWait })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'wait', duration: 0.25 },
		})
		expect(continuationTransforms).toBe(1)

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
		const rawCall = await callingNode.run(context)
		expect(rawCall).toBe(authoredCall)
		continuationTransforms = 0
		expect(callingNode.process({ getOutput: () => rawCall })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'call', children: { child: request } },
		})
		expect(continuationTransforms).toBe(1)
	})

	it('validates wait pauses with one transformed continuation', async () => {
		let continuationTransforms = 0
		const waitOutcome = {
			status: 'pause',
			continuation: 'resume',
			pause: { type: 'wait', duration: 0.25 },
		} as const
		const waitingNode = Node.from({
			output: v.undefined(),
			continuation: v.string().pipe((value) => {
				continuationTransforms += 1
				return value.length
			}),
			run: () => waitOutcome,
		})
		const rawWait = await waitingNode.run({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' as const }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		})
		expect(rawWait).toBe(waitOutcome)
		expect(waitingNode.process({ getOutput: () => rawWait })).toEqual({
			status: 'pause',
			continuation: 6,
			pause: { type: 'wait', duration: 0.25 },
		})
		expect(continuationTransforms).toBe(1)
	})

	it('rejects invalid wait durations and continuation data', () => {
		const waitingNode = Node.from({
			output: v.undefined(),
			continuation: v.string().pipe((value) => value.length),
			run: () => ({ status: 'success', value: undefined }),
		})
		for (const invalidWait of [
			{ status: 'pause', continuation: 'resume', pause: { type: 'wait', duration: 0 } },
			{ status: 'pause', continuation: 'resume', pause: { type: 'wait', duration: Number.POSITIVE_INFINITY } },
			{ status: 'pause', continuation: 'resume', pause: { type: 'wait', duration: 'soon' } },
		]) {
			expect(waitingNode.process({ getOutput: () => invalidWait })).toEqual({
				status: 'failure',
				error: { code: 'execution', message: 'Node returned an unsupported outcome' },
			})
		}
		expect(
			waitingNode.process({
				getOutput: () => ({ status: 'pause', continuation: 42, pause: { type: 'wait', duration: 1 } }),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'continuation', message: 'Node validation failed' },
		})

		const withoutContinuation = Node.from({
			output: v.undefined(),
			run: () => ({ status: 'success', value: undefined }),
		})
		expect(
			withoutContinuation.process({
				getOutput: () => ({ status: 'pause', continuation: null, pause: { type: 'wait', duration: 1 } }),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		const withoutError = Node.from({ output: v.undefined(), run: () => ({ status: 'success', value: undefined }) })
		expect(withoutError.process({ getOutput: () => ({ status: 'error', error: undefined }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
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
		expect(node.process({ getOutput: () => ({ status: 'success', value: undefined }) })).toEqual({
			status: 'success',
			value: undefined,
		})
		expect(node.process({ getOutput: () => ({ status: 'success' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(node.process({ getOutput: () => ({ status: 'error', error: undefined }) })).toEqual({
			status: 'error',
			error: undefined,
		})
		expect(node.process({ getOutput: () => ({ status: 'error' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(
			node.process({
				getOutput: () => ({ status: 'pause', continuation: undefined, pause: { type: 'wait', duration: 1 } }),
			}),
		).toEqual({ status: 'pause', continuation: undefined, pause: { type: 'wait', duration: 1 } })
		expect(node.process({ getOutput: () => ({ status: 'pause', pause: { type: 'wait', duration: 1 } }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(node.process({ getOutput: () => ({ status: 'failure' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(
			node.process({
				getOutput: () => ({
					status: 'failure',
					error: { code: 'execution', message: 'Node run failed' },
					extra: true,
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(node.process({ getOutput: () => ({ status: 'success', value: 'four', extra: true }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(node.process({ getOutput: () => ({ status: 'error', error: undefined, extra: true }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(
			node.process({
				getOutput: () => ({
					status: 'pause',
					continuation: undefined,
					pause: { type: 'wait', duration: 1 },
					extra: true,
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(
			node.process({
				getOutput: () => ({
					status: 'failure',
					error: { code: 'execution', message: 'x', unexpected: true },
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(
			node.process({
				getOutput: () => ({
					status: 'failure',
					error: {
						code: 'validation',
						boundary: 'output',
						message: 'Node validation failed',
						unexpected: true,
					},
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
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

		expect(node.process({ getOutput: () => outcome })).toEqual({
			status: 'pause',
			continuation: null,
			pause: { type: 'call', children: { ' child ': request } },
		})
		expect(
			node.process({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: { type: 'call', children: {} },
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})

		expect(
			node.process({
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
			node.process({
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
			node.process({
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
				node.process({
					getOutput: () => ({
						status: 'pause',
						continuation: null,
						pause: { type: 'call', children: invalidChildRequests },
					}),
				}),
			).toEqual({
				status: 'failure',
				error: { code: 'execution', message: 'Node returned an unsupported outcome' },
			})
		}
		expect(
			node.process({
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
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
	})

	it('rejects malformed nested pause envelopes and old flattened statuses', () => {
		const node = Node.from({
			output: v.undefined(),
			continuation: v.undefined(),
			run: () => ({ status: 'success', value: undefined }),
		})
		const invalidOutcomes: unknown[] = [
			{ status: 'wait', duration: 1, continuation: undefined },
			{ status: 'callChildren', children: { child: {} }, continuation: undefined },
			{ status: 'pause', continuation: undefined },
			{ status: 'pause', continuation: undefined, pause: null },
			{ status: 'pause', continuation: undefined, pause: { duration: 1 } },
			{ status: 'pause', continuation: undefined, pause: { type: 'later' } },
			{ status: 'pause', continuation: undefined, pause: { type: 'wait' } },
			{ status: 'pause', continuation: undefined, pause: { type: 'call' } },
			{ status: 'pause', continuation: undefined, pause: { type: 'wait', duration: 1, children: {} } },
			{ status: 'pause', continuation: undefined, pause: { type: 'call', children: {}, duration: 1 } },
			{ status: 'pause', continuation: undefined, pause: { type: 'call', children: {}, wait: true } },
			{ status: 'pause', continuation: undefined, pause: { type: 'wait', duration: 1 }, duration: 1 },
			{ status: 'pause', continuation: undefined, pause: { type: 'call', children: {} }, children: {} },
			{ status: 'wait', duration: 1, continuation: undefined },
			{ status: 'callChildren', children: { child: {} }, continuation: undefined },
		]
		for (const invalidOutcome of invalidOutcomes) {
			const processed = node.process({ getOutput: () => invalidOutcome })
			if (processed.status !== 'failure') throw new Error('Expected malformed pause rejection')
			expect(processed).toEqual({
				status: 'failure',
				error: { code: 'execution', message: 'Node returned an unsupported outcome' },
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
		const processed = node.process({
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
			error: { code: 'validation', boundary: 'continuation', message: 'Node validation failed' },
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
			error: { code: 'execution', message: 'Node preparation failed' },
		})
		expect(
			node.process({
				getOutput: () => {
					throw new Error('private processing detail')
				},
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node processing failed' },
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
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		}
		expect(await throwingNode.run(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node run failed' },
		})
		const malformed = Node.from({
			output: v.undefined(),
			run: (() => null) as unknown as () => { status: 'success'; value: undefined },
		})
		expect(await malformed.run(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		const unknownStatus = Node.from({
			output: v.undefined(),
			run: (() => ({ status: 'future' })) as unknown as () => { status: 'success'; value: undefined },
		})
		expect(await unknownStatus.run(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		const flattenedWait = Node.from({
			output: v.undefined(),
			continuation: v.undefined(),
			run: (() => ({ status: 'wait' })) as unknown as () => { status: 'success'; value: undefined },
		})
		const flattenedWaitOutcome = await flattenedWait.run(context)
		if (flattenedWaitOutcome.status !== 'failure') throw new Error('Expected flattened wait rejection')
		expect(flattenedWaitOutcome).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		const flattenedCall = Node.from({
			output: v.undefined(),
			continuation: v.undefined(),
			run: (() => ({ status: 'callChildren' })) as unknown as () => { status: 'success'; value: undefined },
		})
		const flattenedCallOutcome = await flattenedCall.run(context)
		if (flattenedCallOutcome.status !== 'failure') throw new Error('Expected flattened call rejection')
		expect(flattenedCallOutcome).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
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
				if (turn.type === 'start')
					return { status: 'pause', continuation: '7', pause: { type: 'wait', duration: 1 } }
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
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		}
		const rawWait = await node.run(start)
		const processedWait = node.process({ getOutput: () => rawWait })
		expect(processedWait).toEqual({ status: 'pause', continuation: 7, pause: { type: 'wait', duration: 1 } })
		if (processedWait.status !== 'pause' || processedWait.pause.type !== 'wait')
			throw new Error('Expected processed wait pause')
		const resumed = await node.run({
			getInput: () => undefined,
			getTurn: () => ({ type: 'resume' as const, continuation: processedWait.continuation }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		})
		expect(resumed).toEqual({ status: 'success', value: '7' })
		expect(node.process({ getOutput: () => resumed })).toEqual({ status: 'success', value: 7 })
		expect(prepares).toBe(0)
	})
}
