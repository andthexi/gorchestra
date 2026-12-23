import { Schema, type Infer } from '@gorchestra/schema'
import { language } from '@gorchestra/schema-language'
import { expectTypeOf, it } from 'vitest'

import { Node } from './index.js'
import type {
	ExecutionContext,
	FailureDetails,
	NodeOutcome,
	NodeValidationFailure,
	ProcessedNodeOutcome,
	RawNodeOutcome,
	ValidationError,
} from './index.js'

const s = language.compile()

if (import.meta.vitest) {
	const { expect } = import.meta.vitest
	let observedErrors: ValidationError[] | undefined
	const observeErrors = (schema: Schema<string>) => {
		const validate = schema.validate
		schema.validate = function (this: void, value) {
			const result = validate.call(schema, value)
			if (!result.valid) observedErrors = result.errors
			return result
		}
		return schema
	}
	const diagnosticSchema = () =>
		new Schema<string>((context) => {
			const collectErrors = (errors: Parameters<typeof context.collectErrors>[0]) => context.collectErrors(errors)
			collectErrors([{ path: [], messages: ['root first', 'duplicate'] }])
			collectErrors([{ path: [], messages: ['duplicate', 'root last'] }])
			collectErrors([{ path: ['items', 0, 'value'], messages: ['nested', 'nested'] }])
			collectErrors([{ path: ['items', 0, 'literal.key'], messages: ['dotted key'] }])
			return true
		})
	const expectedValidationErrors: ValidationError[] = [
		{ path: [], messages: ['root first', 'duplicate', 'duplicate', 'root last'] },
		{ path: ['items', 0, 'value'], messages: ['nested', 'nested'] },
		{ path: ['items', 0, 'literal.key'], messages: ['dotted key'] },
	]

	it('prepares, runs and processes common Schema values without transformation or replaying behavior', async () => {
		let businessEffects = 0
		const node = Node.from({
			input: s.string(),
			output: s.string(),
			run: (context) => {
				businessEffects += 1
				return { status: 'success', value: context.getInput() }
			},
		})
		const callerInput = 'input text'
		const prepared = node.prepare({ getInput: () => callerInput })
		if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected prepared input')
		expect(prepared.input).toBe(callerInput)
		expect(businessEffects).toBe(0)

		const raw = await node.run({
			getInput: () => prepared.input,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		})
		expect(raw).toEqual({ status: 'success', value: callerInput })
		expect(businessEffects).toBe(1)
		const processed = node.process({ getOutput: () => raw })
		expect(processed).toEqual({ status: 'success', value: callerInput })
		if (processed.status !== 'success' || raw.status !== 'success') throw new Error('Expected successful outcome')
		expect(processed.value).toBe(raw.value)
		expect(node.process({ getOutput: () => raw })).toEqual(processed)
		expect(businessEffects).toBe(1)
	})

	it('preserves the identity of nested object inputs and outputs', () => {
		const callerInput = { name: 'Ada', profile: { score: 7 } }
		const node = Node.from({
			input: s.object({ name: s.string(), profile: s.object({ score: s.number() }) }),
			output: s.object({ name: s.string(), profile: s.object({ score: s.number() }) }),
			run: (context) => ({ status: 'success', value: context.getInput() }),
		})
		const prepared = node.prepare({ getInput: () => callerInput })
		if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected prepared input')
		expect(prepared.input).toBe(callerInput)
		const raw = { status: 'success', value: callerInput } as const
		const processed = node.process({ getOutput: () => raw })
		if (processed.status !== 'success') throw new Error('Expected processed success')
		expect(processed.value).toBe(callerInput)
	})

	it('rejects invalid declared input before authored behavior and invalid output during processing', async () => {
		let businessEffects = 0
		const node = Node.from({
			input: s.string(),
			output: s.string(),
			run: (context) => {
				businessEffects += 1
				return { status: 'success', value: context.getInput() }
			},
		})
		expect(node.prepare({ getInput: () => 42 })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'input', errors: [{ path: [], messages: ['Must be a string'] }] },
		})
		expect(businessEffects).toBe(0)
		const accepted = node.prepare({ getInput: () => 'valid' })
		if (accepted.status !== 'success' || !('input' in accepted)) throw new Error('Expected prepared input')
		const raw = await node.run({
			getInput: () => accepted.input,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		})
		expect(businessEffects).toBe(1)
		expect(node.process({ getOutput: () => ({ status: 'success', value: 42 }) })).toEqual({
			status: 'failure',
			error: { code: 'validation', boundary: 'output', errors: [{ path: [], messages: ['Must be a string'] }] },
		})
		expect(node.process({ getOutput: () => raw })).toEqual({ status: 'success', value: 'valid' })
		expect(businessEffects).toBe(1)
	})

	it('forwards grouped validation paths, message order, and the original errors array at every value boundary', () => {
		let businessEffects = 0
		const input = observeErrors(diagnosticSchema())
		const inputNode = Node.from({
			input,
			output: s.string(),
			run: () => {
				businessEffects += 1
				return { status: 'success', value: 'unused' }
			},
		})
		const prepared = inputNode.prepare({ getInput: () => 'private rejected input' })
		const inputErrors = observedErrors
		expect(prepared.status).toBe('failure')
		if (prepared.status !== 'failure' || prepared.error.code !== 'validation')
			throw new Error('Expected input validation failure')
		expect(prepared.error.boundary).toBe('input')
		expect(prepared.error.errors).toEqual(expectedValidationErrors)
		expect(prepared.error.errors).toBe(inputErrors)
		expect(JSON.stringify(prepared)).not.toContain('private rejected input')
		expect(businessEffects).toBe(0)

		const output = observeErrors(diagnosticSchema())
		const outputNode = Node.from({
			output,
			run: () => ({ status: 'success', value: 'unused' }),
		})
		const outputFailure = outputNode.process({
			getOutput: () => ({ status: 'success', value: 'private rejected output' }),
		})
		const outputErrors = observedErrors
		if (outputFailure.status !== 'failure' || outputFailure.error.code !== 'validation')
			throw new Error('Expected output validation failure')
		expect(outputFailure.error.boundary).toBe('output')
		expect(outputFailure.error.errors).toEqual(expectedValidationErrors)
		expect(outputFailure.error.errors).toBe(outputErrors)
		expect(JSON.stringify(outputFailure)).not.toContain('private rejected output')

		const error = observeErrors(diagnosticSchema())
		const errorNode = Node.from({
			output: s.string(),
			error,
			run: () => ({ status: 'success', value: 'unused' }),
		})
		const errorFailure = errorNode.process({
			getOutput: () => ({ status: 'error', error: 'private rejected error' }),
		})
		const errorErrors = observedErrors
		if (errorFailure.status !== 'failure' || errorFailure.error.code !== 'validation')
			throw new Error('Expected domain-error validation failure')
		expect(errorFailure.error.boundary).toBe('error')
		expect(errorFailure.error.errors).toEqual(expectedValidationErrors)
		expect(errorFailure.error.errors).toBe(errorErrors)
		expect(JSON.stringify(errorFailure)).not.toContain('private rejected error')

		const continuation = observeErrors(diagnosticSchema())
		const continuationNode = Node.from({
			output: s.string(),
			continuation,
			run: () => ({ status: 'success', value: 'unused' }),
		})
		const continuationFailure = continuationNode.process({
			getOutput: () => ({
				status: 'pause',
				continuation: 'private rejected continuation',
				pause: {
					type: 'call',
					get children() {
						throw new Error('Children must not be inspected')
					},
				},
			}),
		})
		const continuationErrors = observedErrors
		if (continuationFailure.status !== 'failure' || continuationFailure.error.code !== 'validation')
			throw new Error('Expected continuation validation failure')
		expect(continuationFailure.error.boundary).toBe('continuation')
		expect(continuationFailure.error.errors).toEqual(expectedValidationErrors)
		expect(continuationFailure.error.errors).toBe(continuationErrors)
		expect(JSON.stringify(continuationFailure)).not.toContain('private rejected continuation')
	})

	it('preserves extra input properties instead of stripping validated object values', () => {
		const callerInput = { name: 'Ada', extra: 'preserved' }
		const node = Node.from({
			input: s.object({ name: s.string() }),
			output: s.object({ name: s.string() }),
			run: (context) => ({ status: 'success', value: context.getInput() }),
		})
		const prepared = node.prepare({ getInput: () => callerInput })
		if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected prepared input')
		expect(prepared.input).toBe(callerInput)
		const processed = node.process({ getOutput: () => ({ status: 'success', value: callerInput }) })
		if (processed.status !== 'success') throw new Error('Expected processed success')
		expect(processed.value).toBe(callerInput)
		expect((processed.value as typeof callerInput).extra).toBe('preserved')
	})

	it('passes authored Failure outcomes through processing unchanged', async () => {
		const authoredFailure = {
			status: 'failure',
			error: { code: 'execution', message: 'Node run failed' },
		} as const
		const node = Node.from({ output: s.string(), run: () => authoredFailure })
		const raw = await node.run({
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		})
		expect(raw).toBe(authoredFailure)
		expect(node.process({ getOutput: () => raw })).toBe(authoredFailure)
	})

	it('preserves valid validation Failure outcomes and rejects malformed or unknown Failure details', () => {
		const node = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'unused' }) })
		const authoredFailure = {
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'output',
				errors: [{ path: ['items', 0, 'literal.key'], messages: ['first', 'duplicate', 'duplicate'] }],
			},
		} as const
		expect(node.process({ getOutput: () => authoredFailure })).toBe(authoredFailure)

		const invalidFailures: unknown[] = [
			{ status: 'failure', error: { code: 'validation', boundary: 'output' } },
			{ status: 'failure', error: { code: 'validation', boundary: 'output', errors: [], extra: true } },
			{
				status: 'failure',
				error: {
					code: 'validation',
					boundary: 'output',
					errors: [{ path: [false], messages: ['invalid path'] }],
				},
			},
			{ status: 'failure', error: { code: 'execution', message: 'failed', extra: true } },
			{ status: 'failure', error: { code: 'future', message: 'failed' } },
			{ status: 'failure' },
			{ status: 'failure', error: {}, extra: true },
			{ status: 'future', error: 'unknown status' },
			false,
		]
		for (const invalid of invalidFailures)
			expect(node.process({ getOutput: () => invalid })).toEqual({
				status: 'failure',
				error: { code: 'execution', message: 'Node returned an unsupported outcome' },
			})
	})

	it('retains wait and call pause envelope validation independently of continuation schemas', () => {
		const node = Node.from({
			output: new Schema<undefined>(() => true),
			continuation: new Schema<null>((context) => (context.value === null ? true : 'Expected null')),
			run: () => ({ status: 'success', value: undefined }),
		})
		const request = { node: { source: 'catalog', package: 'pkg', node: 'entry' } }
		expect(
			node.process({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: { type: 'call', children: { child: request } },
				}),
			}),
		).toEqual({ status: 'pause', continuation: null, pause: { type: 'call', children: { child: request } } })
		for (const invalid of [
			{ status: 'pause', continuation: null },
			{ status: 'pause', continuation: null, pause: null },
			{ status: 'pause', continuation: null, pause: { type: 'wait' } },
			{ status: 'pause', continuation: null, pause: { type: 'wait', duration: 0 } },
			{ status: 'pause', continuation: null, pause: { type: 'wait', duration: Infinity } },
			{ status: 'pause', continuation: null, pause: { type: 'wait', duration: 1, children: {} } },
			{ status: 'pause', continuation: null, pause: { type: 'call' } },
			{ status: 'pause', continuation: null, pause: { type: 'call', children: {}, duration: 1 } },
			{ status: 'pause', continuation: null, pause: { type: 'call', children: {}, wait: true } },
			{ status: 'pause', continuation: null, pause: { type: 'later', duration: 1 } },
			{ status: 'pause', continuation: null, pause: { type: 'wait', duration: 1 }, extra: true },
			{ status: 'pause', continuation: null, pause: { type: 'call', children: {} }, children: {} },
		]) {
			expect(node.process({ getOutput: () => invalid })).toEqual({
				status: 'failure',
				error: { code: 'execution', message: 'Node returned an unsupported outcome' },
			})
		}
	})

	it('rejects invalid child keys and request shapes while accepting explicit undefined input', () => {
		const node = Node.from({
			output: new Schema<undefined>(() => true),
			continuation: new Schema<null>((context) => (context.value === null ? true : 'Expected null')),
			run: () => ({ status: 'success', value: undefined }),
		})
		const request = { node: { source: ' catalog ', package: 'pkg', node: 'entry' }, input: { value: 1 } }
		expect(
			node.process({
				getOutput: () => ({
					status: 'pause',
					continuation: null,
					pause: { type: 'call', children: { ' child ': request } },
				}),
			}),
		).toEqual({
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
			null,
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

	it('validates error and continuation payloads without transforming them', () => {
		const node = Node.from({
			output: s.string(),
			error: s.object({ code: s.string() }),
			continuation: s.object({ cursor: s.number() }),
			run: () => ({ status: 'success', value: 'done' }),
		})
		const domainError = { code: 'invalid' }
		expect(node.process({ getOutput: () => ({ status: 'error', error: domainError }) })).toEqual({
			status: 'error',
			error: domainError,
		})
		expect(node.process({ getOutput: () => ({ status: 'error', error: { code: 2 } }) })).toEqual({
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'error',
				errors: [{ path: ['code'], messages: ['Must be a string'] }],
			},
		})
		const continuation = { cursor: 3 }
		const pause = { status: 'pause', continuation, pause: { type: 'wait', duration: 0.25 } }
		expect(node.process({ getOutput: () => pause })).toEqual({
			status: 'pause',
			continuation,
			pause: { type: 'wait', duration: 0.25 },
		})
		expect(node.process({ getOutput: () => ({ ...pause, continuation: { cursor: 'later' } }) })).toEqual({
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'continuation',
				errors: [{ path: ['cursor'], messages: ['Must be a finite number'] }],
			},
		})
		const withoutDeclarations = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'done' }) })
		expect(withoutDeclarations.process({ getOutput: () => ({ status: 'error', error: 'invalid' }) })).toMatchObject(
			{
				status: 'failure',
				error: { code: 'execution' },
			},
		)
		expect(
			withoutDeclarations.process({
				getOutput: () => ({ status: 'pause', continuation: {}, pause: { type: 'wait', duration: 0.25 } }),
			}),
		).toMatchObject({ status: 'failure', error: { code: 'execution' } })
	})

	it('preserves absent capability and authored input defaults as distinct behaviors', () => {
		let inputReads = 0
		const absentInput = Node.from({ output: s.string(), run: () => ({ status: 'success', value: 'done' }) })
		expect(
			absentInput.prepare({
				getInput: () => {
					inputReads += 1
					return 'ignored'
				},
			}),
		).toEqual({ status: 'success' })
		expect(inputReads).toBe(0)

		let defaultRuns = 0
		const defaultInputSchema = new Schema<string>((context) => {
			if (context.value === undefined) return true
			return typeof context.value === 'string' ? true : 'Expected text'
		})
		const declaredInput = Node.from({
			input: defaultInputSchema,
			output: s.string(),
			run: (context) => {
				defaultRuns += 1
				return { status: 'success', value: context.getInput() ?? 'authored fallback' }
			},
		})
		const prepared = declaredInput.prepare({ getInput: () => undefined })
		expect(prepared).toEqual({ status: 'success', input: undefined })
		if (prepared.status !== 'success' || !('input' in prepared)) throw new Error('Expected declared input')
		expect(prepared.input).toBeUndefined()
		const raw = declaredInput.run({
			getInput: () => prepared.input,
			getTurn: () => ({ type: 'start' }),
			getChildResult: () => Promise.resolve({ status: 'none' }),
		})
		return raw.then((outcome) => {
			expect(outcome).toEqual({ status: 'success', value: 'authored fallback' })
			expect(declaredInput.process({ getOutput: () => outcome })).toEqual({
				status: 'success',
				value: 'authored fallback',
			})
			expect(defaultRuns).toBe(1)
		})
	})

	it('validates missing and explicit undefined values independently for outcome payloads', () => {
		const undefinedSchema = new Schema<string | undefined>((context) =>
			context.value === undefined || typeof context.value === 'string' ? true : 'Expected optional text',
		)
		const undefinedOutput = new Schema<undefined>(() => true)
		const outputNode = Node.from({ output: undefinedOutput, run: () => ({ status: 'success', value: undefined }) })
		expect(outputNode.process({ getOutput: () => ({ status: 'success', value: undefined }) })).toEqual({
			status: 'success',
			value: undefined,
		})
		expect(outputNode.process({ getOutput: () => ({ status: 'success' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		const explicitlyDeclared = Node.from({
			input: undefinedSchema,
			output: s.string(),
			error: undefinedSchema,
			continuation: undefinedSchema,
			run: (context) => {
				context.getInput()
				const turn = context.getTurn()
				if (turn.type === 'resume') expect(turn.continuation).toBeUndefined()
				return { status: 'success', value: 'done' }
			},
		})
		expect(explicitlyDeclared.prepare({ getInput: () => undefined })).toEqual({
			status: 'success',
			input: undefined,
		})
		const authoredError = { status: 'error', error: undefined }
		expect(explicitlyDeclared.process({ getOutput: () => authoredError })).toEqual({
			status: 'error',
			error: undefined,
		})
		expect(explicitlyDeclared.process({ getOutput: () => ({ status: 'error' }) })).toMatchObject({
			status: 'failure',
			error: { code: 'execution' },
		})
		const authoredPause = {
			status: 'pause',
			continuation: undefined,
			pause: { type: 'wait', duration: 0.25 },
		}
		expect(explicitlyDeclared.process({ getOutput: () => authoredPause })).toEqual({
			status: 'pause',
			continuation: undefined,
			pause: { type: 'wait', duration: 0.25 },
		})
		expect(
			explicitlyDeclared.process({
				getOutput: () => ({ status: 'pause', pause: { type: 'wait', duration: 0.25 } }),
			}),
		).toMatchObject({ status: 'failure', error: { code: 'execution' } })
	})

	it('contains authored Schema exceptions at their existing phase boundary', () => {
		const throwing = new Schema<string>(() => {
			throw new Error('private schema detail')
		})
		const node = Node.from({
			input: throwing,
			output: throwing,
			error: throwing,
			continuation: throwing,
			run: () => ({ status: 'success', value: 'unused' }),
		})
		expect(node.prepare({ getInput: () => 'input' })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node preparation failed' },
		})
		expect(node.process({ getOutput: () => ({ status: 'success', value: 'output' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node processing failed' },
		})
		expect(node.process({ getOutput: () => ({ status: 'error', error: 'error' }) })).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node processing failed' },
		})
		expect(
			node.process({
				getOutput: () => ({
					status: 'pause',
					continuation: 'continuation',
					pause: { type: 'wait', duration: 0.25 },
				}),
			}),
		).toEqual({ status: 'failure', error: { code: 'execution', message: 'Node processing failed' } })
	})

	it('preserves explicit value inference through Node.from and its public facade', () => {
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
				const name: string = context.getInput().name
				const score: number = context.getInput().score
				const turn = context.getTurn()
				if (turn.type === 'resume') {
					const cursor: number = turn.continuation.cursor
					expectTypeOf(cursor).toEqualTypeOf<number>()
				}
				const success: RawNodeOutcome<typeof output, typeof error, typeof continuation> = {
					status: 'success',
					value: { greeting: name, score },
				}
				const domainError: RawNodeOutcome<typeof output, typeof error, typeof continuation> = {
					status: 'error',
					error: { code: 'invalid' },
				}
				const pause: RawNodeOutcome<typeof output, typeof error, typeof continuation> = {
					status: 'pause',
					continuation: { cursor: score },
					pause: { type: 'wait', duration: 0.25 },
				}
				const processed: ProcessedNodeOutcome<typeof output, typeof error, typeof continuation> = {
					status: 'success',
					value: { greeting: 'typed', score: 1 },
				}
				expectTypeOf(success.value).toEqualTypeOf<Infer<typeof output>>()
				expectTypeOf(domainError.error).toEqualTypeOf<Infer<typeof error>>()
				expectTypeOf(pause.continuation).toEqualTypeOf<Infer<typeof continuation>>()
				expectTypeOf(processed.value).toEqualTypeOf<Infer<typeof output>>()
				return success
			},
		})
		expectTypeOf(node.run)
			.parameter(0)
			.toMatchTypeOf<ExecutionContext<{ name: string; score: number }, typeof continuation>>()
		expectTypeOf<ReturnType<typeof node.process>>().toMatchTypeOf<
			ProcessedNodeOutcome<typeof output, typeof error, typeof continuation>
		>()
		expectTypeOf<Infer<typeof input>>().toMatchTypeOf<{ name: string; score: number }>()
		expectTypeOf<Infer<typeof output>>().toMatchTypeOf<{ greeting: string; score: number }>()
		expectTypeOf<NodeOutcome<typeof output, typeof error, typeof continuation>>().toMatchTypeOf<
			RawNodeOutcome<typeof output, typeof error, typeof continuation>
		>()
		expectTypeOf<ProcessedNodeOutcome<typeof output, typeof error, typeof continuation>>().toEqualTypeOf<
			RawNodeOutcome<typeof output, typeof error, typeof continuation>
		>()
	})

	it('enforces JSON-compatible Schema values and outcome capability gates in ordinary project types', () => {
		const optionalInput = new Schema<{ name?: string; nested: readonly [string, number] }>(() => true)
		const output = s.tuple([s.string().min(1), s.number()])
		const error = s.object({ code: s.string() })
		const continuation = new Schema<{ token?: string | undefined }>(() => true)
		const node = Node.from({
			input: optionalInput,
			output,
			error,
			continuation,
			run: (context) => {
				const name: string | undefined = context.getInput().name
				const pair: readonly [string, number] = context.getInput().nested
				const success: RawNodeOutcome<typeof output, typeof error, typeof continuation> = {
					status: 'success',
					value: [name ?? pair[0], pair[1]],
				}
				const domainError: RawNodeOutcome<typeof output, typeof error, typeof continuation> = {
					status: 'error',
					error: { code: 'invalid' },
				}
				const pause: RawNodeOutcome<typeof output, typeof error, typeof continuation> = {
					status: 'pause',
					continuation: { token: name },
					pause: { type: 'wait', duration: 0.25 },
				}
				expectTypeOf(success.value).toEqualTypeOf<Infer<typeof output>>()
				expectTypeOf(domainError.error).toEqualTypeOf<Infer<typeof error>>()
				expectTypeOf(pause.continuation).toEqualTypeOf<Infer<typeof continuation>>()
				return success
			},
		})
		expect(node).toBeInstanceOf(Node)
		expectTypeOf<ReturnType<typeof node.process>>().toEqualTypeOf<
			ProcessedNodeOutcome<typeof output, typeof error, typeof continuation>
		>()

		type NoOptionalOutcomes = RawNodeOutcome<typeof output, undefined, undefined>
		expectTypeOf<NodeValidationFailure>().toMatchTypeOf<FailureDetails>()
		const successOnly: NoOptionalOutcomes = { status: 'success', value: ['ok', 1] }
		expectTypeOf(successOnly.value).toEqualTypeOf<Infer<typeof output>>()
		// @ts-expect-error An undeclared domain-error schema does not grant error capability.
		const undeclaredError: NoOptionalOutcomes = { status: 'error', error: 'invalid' }
		const undeclaredPause: NoOptionalOutcomes = {
			// @ts-expect-error An undeclared continuation schema does not grant pause capability.
			status: 'pause',
			continuation: 'resume',
			pause: { type: 'wait', duration: 1 },
		}
		void undeclaredError
		void undeclaredPause

		const invalidRawOutput = Node.from({
			// @ts-expect-error Node schemas require Schema values rather than raw values.
			output: 'text',
			run: () => ({ status: 'success', value: 'text' }),
		})
		const invalidJsonOutput = Node.from({
			// @ts-expect-error A JSON-incompatible Schema value cannot define a Node contract.
			output: new Schema<() => string>(() => true),
			run: () => ({ status: 'success', value: () => 'text' }),
		})
		const invalidJsonInput = Node.from({
			// @ts-expect-error A JSON-incompatible input Schema value cannot define a Node contract.
			input: new Schema<{ callback: () => string }>(() => true),
			output,
			run: () => ({ status: 'success', value: ['text', 1] as [string, number] }),
		})
		void invalidRawOutput
		void invalidJsonOutput
		void invalidJsonInput
	})

	it('validates continuation once before inspecting child requests', () => {
		let continuationCalls = 0
		const continuation = new Schema<string>((context) => {
			continuationCalls += 1
			return context.value === 'valid' ? true : 'Invalid continuation'
		})
		const node = Node.from({
			output: s.string(),
			continuation,
			run: () => ({ status: 'success', value: 'unused' }),
		})
		const result = node.process({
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
		expect(result).toEqual({
			status: 'failure',
			error: {
				code: 'validation',
				boundary: 'continuation',
				errors: [{ path: [], messages: ['Invalid continuation'] }],
			},
		})
		expect(continuationCalls).toBe(1)
	})

	it('contains phase exceptions and maps malformed authored outcomes safely', async () => {
		const node = Node.from({
			input: s.string(),
			output: new Schema<string | undefined>(() => true),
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
			output: s.string(),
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
			output: new Schema<string | undefined>(() => true),
			run: (() => null) as unknown as () => { status: 'success'; value: undefined },
		})
		expect(await malformed.run(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
		const unknownStatus = Node.from({
			output: new Schema<string | undefined>(() => true),
			run: (() => ({ status: 'future' })) as unknown as () => { status: 'success'; value: undefined },
		})
		expect(await unknownStatus.run(context)).toEqual({
			status: 'failure',
			error: { code: 'execution', message: 'Node returned an unsupported outcome' },
		})
	})

	it('ignores no-input preparation values and resumes from processed continuation without preparing again', async () => {
		let prepares = 0
		const continuation = s.string()
		const node = Node.from({
			output: s.string(),
			continuation,
			run: (context: ExecutionContext<undefined, typeof continuation>) => {
				const turn = context.getTurn()
				if (turn.type === 'start')
					return { status: 'pause', continuation: 'resume', pause: { type: 'wait', duration: 1 } }
				return { status: 'success', value: turn.continuation }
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
		const start = {
			getInput: () => undefined,
			getTurn: () => ({ type: 'start' as const }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		}
		const rawWait = await node.run(start)
		const processedWait = node.process({ getOutput: () => rawWait })
		if (processedWait.status !== 'pause' || processedWait.pause.type !== 'wait')
			throw new Error('Expected processed wait pause')
		expect(processedWait).toEqual({ status: 'pause', continuation: 'resume', pause: { type: 'wait', duration: 1 } })
		const resumed = await node.run({
			getInput: () => undefined,
			getTurn: () => ({ type: 'resume' as const, continuation: processedWait.continuation }),
			getChildResult: () => Promise.resolve({ status: 'none' as const }),
		})
		expect(resumed).toEqual({ status: 'success', value: 'resume' })
		expect(node.process({ getOutput: () => resumed })).toEqual({ status: 'success', value: 'resume' })
		expect(prepares).toBe(0)
	})
}
