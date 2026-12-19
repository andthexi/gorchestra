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

	it('rejects invalid optional Pipes synchronously without invoking authored behavior', () => {
		let businessEffects = 0
		const output = v.undefined()
		const run = () => {
			businessEffects += 1
			return { status: 'success' as const, value: undefined }
		}
		expect(() => Node.from(null as never)).toThrow('Invalid Node definition')
		expect(() => Node.from({ output, input: {} as typeof output, run } as never)).toThrow('Invalid Node input Pipe')
		expect(() => Node.from({ output, error: {} as typeof output, run })).toThrow('Invalid Node error Pipe')
		expect(() => Node.from({ output, continuation: {} as typeof output, run })).toThrow(
			'Invalid Node continuation Pipe',
		)
		expect(businessEffects).toBe(0)
	})

	it('rejects an invalid output Pipe synchronously before authored behavior', () => {
		let businessEffects = 0
		const output = v.string()
		expect(() =>
			Node.from({
				output: { pipe: output.pipe } as typeof output,
				run: () => {
					businessEffects += 1
					return { status: 'success', value: 'raw' }
				},
			}),
		).toThrow(TypeError)
		expect(businessEffects).toBe(0)
	})

	it('contains throwing construction accessors as safe synchronous TypeErrors', () => {
		let businessEffects = 0
		const run = () => {
			businessEffects += 1
			return { status: 'success' as const, value: undefined }
		}
		const throwingRun = Object.defineProperty({ output: v.undefined() }, 'run', {
			get() {
				throw new Error('private run detail')
			},
		})
		const throwingOutput = Object.defineProperty({ run }, 'output', {
			get() {
				throw new Error('private output detail')
			},
		})
		const throwingPipe = Object.defineProperty({}, 'pipe', {
			get() {
				throw new Error('private Pipe detail')
			},
		})
		const throwingCompiler = Object.defineProperty({ pipe() {} }, 'compile', {
			get() {
				throw new Error('private compiler detail')
			},
		})

		for (const definition of [
			throwingRun,
			throwingOutput,
			{ output: throwingPipe, run },
			{ output: throwingCompiler, run },
		] as const) {
			let error: unknown
			try {
				Node.from(definition as never)
			} catch (thrown) {
				error = thrown
			}
			expect(error).toBeInstanceOf(TypeError)
			if (!(error instanceof Error)) throw new Error('Expected a construction TypeError')
			expect(error.message).not.toContain('private')
		}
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

	it('processes valid waits and rejects missing or forbidden outcome contracts', async () => {
		const waitingNode = Node.from({
			output: v.undefined(),
			continuation: v.string().pipe((value) => value.length),
			run: () => ({ status: 'wait', duration: 0.25, continuation: 'resume' }),
		})
		const context = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' as const }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		}
		const rawWait = await waitingNode.run(context)
		expect(rawWait).toEqual({ status: 'wait', duration: 0.25, continuation: 'resume' })
		expect(waitingNode.process({ getOutput: () => rawWait })).toEqual({
			status: 'wait',
			duration: 0.25,
			continuation: 6,
		})
		expect(
			waitingNode.process({ getOutput: () => ({ status: 'wait', duration: 0, continuation: 'resume' }) }),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(
			waitingNode.process({
				getOutput: () => ({ status: 'wait', duration: Number.POSITIVE_INFINITY, continuation: 'resume' }),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		expect(waitingNode.process({ getOutput: () => ({ status: 'wait', duration: 1, continuation: 42 }) })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'continuation', message: 'Node validation failed' },
		})

		const withoutContinuation = Node.from({
			output: v.undefined(),
			run: () => ({ status: 'success', value: undefined }),
		})
		expect(
			withoutContinuation.process({ getOutput: () => ({ status: 'wait', duration: 1, continuation: null }) }),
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
		expect(node.process({ getOutput: () => ({ status: 'wait', duration: 1, continuation: undefined }) })).toEqual({
			status: 'wait',
			duration: 1,
			continuation: undefined,
		})
		expect(node.process({ getOutput: () => ({ status: 'wait', duration: 1 }) })).toEqual({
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
			node.process({ getOutput: () => ({ status: 'wait', duration: 1, continuation: undefined, extra: true }) }),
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
		const outcome = { status: 'callChildren', children: { ' child ': request }, continuation: null }

		expect(node.process({ getOutput: () => outcome })).toEqual({
			status: 'callChildren',
			children: { ' child ': request },
			continuation: null,
		})
		expect(
			node.process({
				getOutput: () => ({
					status: 'callChildren',
					children: {},
					continuation: null,
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})

		expect(
			node.process({
				getOutput: () => ({
					status: 'callChildren',
					children: { child: { node: request.node, input: undefined } },
					continuation: null,
				}),
			}),
		).toEqual({
			status: 'callChildren',
			children: { child: { node: request.node, input: undefined } },
			continuation: null,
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
			Object.defineProperty({}, 'child', { enumerable: true, get: () => request }),
			Object.defineProperty({ child: request }, Symbol('child'), { enumerable: true, value: request }),
		]
		for (const invalidChildRequests of invalidChildren) {
			expect(
				node.process({
					getOutput: () => ({ status: 'callChildren', children: invalidChildRequests, continuation: null }),
				}),
			).toEqual({
				status: 'failure',
				error: { code: 'execution', message: 'Node returned an unsupported outcome' },
			})
		}
		expect(
			node.process({
				getOutput: () => ({
					status: 'callChildren',
					children: {
						valid: request,
						invalid: { node: { source: 'catalog', package: 'pkg', node: 'entry' }, extra: true },
					},
					continuation: null,
				}),
			}),
		).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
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
	})

	it('ignores no-input preparation values and resumes from processed continuation without preparing again', async () => {
		let prepares = 0
		const continuation = v.string().pipe(Number)
		const node = Node.from({
			output: v.string().pipe(Number),
			continuation,
			run: (context: ExecutionContext<undefined, typeof continuation>) => {
				const turn = context.getTurn()
				if (turn.type === 'start') return { status: 'wait', duration: 1, continuation: '7' }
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
		expect(processedWait).toEqual({ status: 'wait', duration: 1, continuation: 7 })
		if (processedWait.status !== 'wait') throw new Error('Expected processed wait')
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
