import type { ArgumentValue } from './argumentValues.js'
import { ExecutionContext } from './execution.js'
import type { Acceptance, ProofFn } from './guarantees.js'
import type { Metadata } from './utils.js'
import { ValidationContext } from './validators.js'
import type { Runnable, ValidationResult, Validator, ValidatorFn } from './validators.js'

export type UseDescription = Metadata & { type: string; arguments?: unknown[] }

export type UseInstance<Value, Subject = Acceptance<unknown>> =
	Use<Value, false, Subject> | Use<Value, true, Subject> | Use<Value, boolean, Subject>
export type UseAuthoring<Args extends unknown[] = never[], Result = UseInstance<unknown, never>> = (
	...args: Args
) => Result
export type UseFactories<Value> = Record<string, UseAuthoring<never[], UseInstance<Value, never>>>
export type UseFactory<
	Value,
	Args extends unknown[],
	Async extends boolean,
	Subject = Acceptance<unknown>,
> = UseAuthoring<Args, Use<Value, Async, Subject>>
export type UseValue<Instance> = Instance extends Use<infer Value, infer _Async, infer _Subject> ? Value : never
export type UseDefinition<Value, Args extends unknown[], Async extends boolean, Subject = never> = Metadata & {
	type: string
	validator: Validator<Value, Args, Async, Subject>
	arguments: { [Index in keyof Args]: ArgumentValue<Args[Index], unknown> }
}

type State<Value, Subject> = {
	type: string
	arguments: readonly ArgumentValue<unknown, unknown>[]
	validate: ValidatorFn<Value, boolean>
	guarantee: ProofFn<Subject> | undefined
	async: boolean
	metadata: Metadata
}

export class Use<Value, Async extends boolean, Subject = never> implements Runnable<Value, Async> {
	readonly #state: State<Value, Subject>

	protected constructor(
		source:
			| {
					type: string
					arguments: readonly ArgumentValue<unknown, unknown>[]
					validate: ValidatorFn<Value, boolean>
					guarantee: ProofFn<Subject> | undefined
					async: boolean
					metadata: Metadata
			  }
			| UseInstance<Value, Subject>,
	) {
		this.#state = source instanceof Use ? source.#state : source
	}

	static from<Value, Args extends unknown[], Async extends boolean, Subject = never>(
		definition: UseDefinition<Value, Args, Async, Subject>,
	): Use<Value, Async, Subject> {
		const { type, validator, arguments: arguments_, ...metadata } = definition
		const args = [...arguments_]
		const values = args.map((argument) => argument.value) as Args
		const guarantee = validator.guarantee?.compile(...values)
		return new Use<Value, Async, Subject>({
			type,
			arguments: args,
			validate: validator.compile(...values),
			guarantee,
			async: validator.async,
			metadata: { ...metadata },
		})
	}

	protected static withoutGuarantee<Value, Subject>(
		source: UseInstance<Value, Subject>,
	): Use<Value, boolean, Subject> {
		return new Use<Value, boolean, Subject>({ ...source.#state, guarantee: undefined })
	}

	get type(): string {
		return this.#state.type
	}
	get async(): Async {
		return this.#state.async as Async
	}

	compile(): ValidatorFn<Value, Async> {
		return this.#state.validate
	}

	guarantees: [Async] extends [false] ? (provided: UseInstance<unknown, Acceptance<unknown>>) => boolean : never = ((
		provided: UseInstance<unknown, Acceptance<unknown>>,
	) => {
		if (this.async) throw new Error('Cannot synchronously check guarantees for an asynchronous Use')
		const proof = provided.#state.guarantee
		if (proof === undefined) return false
		const ctx = new ExecutionContext(false)
		return ctx.map(
			proof((value, context) => this.#accept(value, context), ctx),
			(result) => result === true,
		)
	}) as [Async] extends [false] ? (provided: UseInstance<unknown, Acceptance<unknown>>) => boolean : never

	async guaranteeAsync(provided: UseInstance<unknown, Acceptance<unknown>>): Promise<boolean> {
		const proof = provided.#state.guarantee
		if (proof === undefined) return false
		const ctx = new ExecutionContext(true)
		return await ctx.map(
			proof((value, context) => this.#accept(value, context), ctx),
			(result) => result === true,
		)
	}

	#accept<Mode extends boolean>(value: unknown, ctx: ExecutionContext<Mode>) {
		const validation = new ValidationContext(ctx.mode)
		return ctx.map(validation.run(this, value), (result) => result.valid)
	}

	validate: [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never = ((value: unknown) => {
		if (this.async) throw new Error('Cannot synchronously validate an asynchronous Use')
		const ctx = new ValidationContext(false)
		return ctx.map<ValidationResult<Value>, ValidationResult<Value>>(this.compile()(value, ctx), (result) => result)
	}) as [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never

	assert: [Async] extends [false] ? (value: unknown) => Value : never = ((value: unknown) => {
		const result = this.validate(value)
		if (result.valid) return result.value
		throw result.error
	}) as [Async] extends [false] ? (value: unknown) => Value : never

	async validateAsync(value: unknown): Promise<ValidationResult<Value>> {
		const ctx = new ValidationContext(true)
		return await this.compile()(value, ctx)
	}
	async assertAsync(value: unknown): Promise<Value> {
		const result = await this.validateAsync(value)
		if (result.valid) return result.value
		throw result.error
	}

	metadata(metadata: Metadata): Use<Value, Async, Subject> {
		return new Use<Value, Async, Subject>({
			...this.#state,
			async: this.async,
			metadata: { ...this.#state.metadata, ...metadata },
		})
	}

	describe(): UseDescription {
		return {
			type: this.#state.type,
			...(this.#state.arguments.length === 0
				? {}
				: { arguments: this.#state.arguments.map((argument) => argument.describe()) }),
			...this.#state.metadata,
		}
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	it('provides Runnable validation and assertion entry points for a bound Use', async () => {
		const { Validator } = await import('./validators.js')
		const validator = new Validator<string, [], false>(
			() => (value, ctx) =>
				typeof value === 'string'
					? ctx.valid(value.trim())
					: ctx.invalid([{ path: [], messages: ['Expected text'] }]),
			false,
		)
		const use = Use.from({ type: 'text', validator, arguments: [] })
		expectTypeOf<typeof use>().toMatchTypeOf<Runnable<string, false>>()
		expectTypeOf<UseAuthoring>().toEqualTypeOf<(...args: never[]) => UseInstance<unknown, never>>()
		expectTypeOf<UseFactory<string, [], false, unknown>>().toEqualTypeOf<() => typeof use>()
		expectTypeOf<Parameters<UseFactory<string, [prefix: string, message?: string], false>>>().toEqualTypeOf<
			[prefix: string, message?: string]
		>()
		expect(use.validate(' text ')).toEqual({ valid: true, value: 'text' })
		expect(use.assert(' text ')).toBe('text')
		expect(await use.validateAsync(' text ')).toEqual({ valid: true, value: 'text' })
		expect(await use.assertAsync(' text ')).toBe('text')
		expect(new ValidationContext(false).run(use, ' text ')).toEqual({ valid: true, value: 'text' })
		expect(await new ValidationContext(true).run(use, ' text ')).toEqual({ valid: true, value: 'text' })
		expect(use.metadata({ label: 'Copy' }).assert(' text ')).toBe('text')
	})

	it('throws the authoritative ValidationError from sync and async assertions', async () => {
		const { Validator } = await import('./validators.js')
		const failure = new ValidationContext(false).invalid([])
		const validator = new Validator<string, [], false>(() => () => failure, false)
		const use = Use.from({ type: 'failure', validator, arguments: [] })
		expect(use.validate('value')).toBe(failure)
		expect(() => use.assert('value')).toThrow(failure.error)
		await expect(use.assertAsync('value')).rejects.toBe(failure.error)
	})

	it('rejects sync execution of declared async Uses before calling validators', async () => {
		const { Validator } = await import('./validators.js')
		let calls = 0
		const validator = new Validator<string, [], true>(
			() => async (value, ctx) => {
				calls += 1
				return ctx.valid(String(await Promise.resolve(value)))
			},
			true,
		)
		const use = Use.from({ type: 'async', validator, arguments: [] })
		expectTypeOf<typeof use.validate>().toEqualTypeOf<never>()
		expectTypeOf<typeof use.assert>().toEqualTypeOf<never>()
		expect(() => Reflect.apply(use.validate, use, ['value'])).toThrow(/asynchronous Use/)
		expect(() => Reflect.apply(use.assert, use, ['value'])).toThrow(/asynchronous Use/)
		expect(() => new ValidationContext(false).run(use, 'value')).toThrow(/asynchronous child/)
		expect(calls).toBe(0)
		expect(await new ValidationContext(true).run(use, 'value')).toEqual({ valid: true, value: 'value' })
		expect(calls).toBe(1)
	})

	it('rejects undeclared thenables without retrying a bound Use validator', async () => {
		const { Validator } = await import('./validators.js')
		let calls = 0
		const validator = new Validator<string, [], false>(
			() =>
				((value: unknown, ctx: ValidationContext<false>) => {
					calls += 1
					return Promise.resolve(ctx.valid(String(value)))
				}) as unknown as ValidatorFn<string, false>,
			false,
		)
		const use = Use.from({ type: 'dishonest', validator, arguments: [] })
		expect(() => use.validate('value')).toThrow(/thenable/)
		expect(calls).toBe(1)
	})

	it('binds once while preserving lazy arguments and immutable metadata', async () => {
		const { ArgumentValue } = await import('./argumentValues.js')
		const { Validator, ValidationContext } = await import('./validators.js')
		let compilations = 0,
			descriptions = 0
		const validator = new Validator<string, [prefix: string], false>((prefix) => {
			compilations += 1
			return (value, ctx) => ctx.valid(prefix + String(value))
		}, false)
		const argument = new ArgumentValue('prefix:', (value) => {
			descriptions += 1
			return value
		})
		const use = Use.from({ type: 'prefix', validator, arguments: [argument] })
		const annotated = use.metadata({ label: 'Named' })
		expectTypeOf<typeof use>().toEqualTypeOf<Use<string, false, unknown>>()
		expect(compilations).toBe(1)
		expect(use.compile()('value', new ValidationContext(false))).toEqual({ valid: true, value: 'prefix:value' })
		expect(descriptions).toBe(0)
		expect(annotated.describe()).toEqual({ type: 'prefix', arguments: ['prefix:'], label: 'Named' })
		expect(use.describe()).toEqual({ type: 'prefix', arguments: ['prefix:'] })
		expect(use.type).toBe('prefix')
		expect(use.async).toBe(false)
		expect(descriptions).toBe(2)
	})
}
