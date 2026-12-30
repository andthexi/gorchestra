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
		} & {
			run: (
				context: RunContext<
					ContractDefinitionSchema<NoInfer<Definition>, 'input'>,
					ContractDefinitionSchema<NoInfer<Definition>, 'continuation'>
				>,
			) => MaybePromise<
				NodeOutcome<
					ContractDefinitionSchema<NoInfer<Definition>, 'output'>,
					ContractDefinitionSchema<NoInfer<Definition>, 'error'>,
					ContractDefinitionSchema<NoInfer<Definition>, 'continuation'>
				>
			>
		},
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
				getChildOutcome: (key: string) => context.getChildOutcome(key),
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
