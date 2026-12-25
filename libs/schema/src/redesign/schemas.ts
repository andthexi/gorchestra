import { Use, type UseDescription, type UseDefinition, type UseFactories } from './uses.js'
import { type Metadata } from './utils.js'
import {
	ValidationContext,
	type Runnable,
	type ValidationPathError,
	type ValidationResult,
	type ValidatorFn,
} from './validators.js'

export type SchemaDescription = UseDescription & { uses?: UseDescription[] }
export type SchemaAuthoring = (
	...args: never[]
) =>
	| Schema<unknown, Record<never, never>, false>
	| Schema<unknown, Record<never, never>, true>
	| Schema<unknown, Record<never, never>, boolean>
export type SchemaFactory<
	Value,
	Args extends unknown[],
	Async extends boolean,
	Factories extends UseFactories<Value> = Record<never, never>,
> = (...args: Args) => SchemaChain<Value, Factories, Async>
export type SchemaValue<Instance> = Instance extends Schema<infer Value, infer _Factories, infer _Async> ? Value : never
export type SchemaFactories<Instance> =
	Instance extends Schema<infer _Value, infer Factories, infer _Async> ? Factories : never

type MergeAsync<Left extends boolean, Right extends boolean> = [Left] extends [true]
	? true
	: [Right] extends [true]
		? true
		: [Left | Right] extends [false]
			? false
			: boolean

type State<Value, Factories, Async extends boolean> = {
	availableUses: Factories
	uses: readonly Use<Value, boolean>[]
	async: Async
	validate: ValidatorFn<Value, boolean>
}

export type SchemaChain<Value, Factories extends UseFactories<Value>, Async extends boolean> = Schema<
	Value,
	Factories,
	Async
> & {
	[Name in keyof Factories]: (
		...args: Parameters<Factories[Name]>
	) => SchemaChain<Value, Omit<Factories, Name>, MergeAsync<Async, ReturnType<Factories[Name]>['async']>>
}

export class Schema<Value, Factories extends UseFactories<Value>, Async extends boolean>
	extends Use<Value, Async>
	implements Runnable<Value, Async>
{
	readonly #state: State<Value, Factories, Async>

	protected constructor(base: Use<Value, boolean>, state: Omit<State<Value, Factories, Async>, 'validate'>) {
		super(base)
		this.#state = { ...state, validate: (value, ctx) => this.#run(value, ctx) }
		const available: Readonly<UseFactories<Value>> = state.availableUses
		for (const [name, factory] of Object.entries(available)) {
			if (name in this) throw new Error(`Use ${name} collides with a Schema member`)
			Object.defineProperty(this, name, {
				enumerable: true,
				value: (...args: unknown[]) => this.chain(name, factory(...(args as never[]))),
			})
		}
	}

	static override from<Value, Args extends unknown[], Async extends boolean>(
		definition: UseDefinition<Value, Args, Async>,
	): SchemaChain<Value, Record<never, never>, Async>
	static override from<Value, Args extends unknown[], Async extends boolean, Factories extends UseFactories<Value>>(
		definition: UseDefinition<Value, Args, Async> & { availableUses: Factories },
	): SchemaChain<Value, Factories, Async>
	static override from<Value, Args extends unknown[], Async extends boolean, Factories extends UseFactories<Value>>(
		definition: UseDefinition<Value, Args, Async> & { availableUses?: Factories },
	): SchemaChain<Value, Factories, Async> | SchemaChain<Value, Record<never, never>, Async> {
		const { availableUses, ...base } = definition
		const use = Use.from(base)
		if (availableUses === undefined)
			return new Schema<Value, Record<never, never>, Async>(use, {
				availableUses: {},
				uses: [],
				async: use.async,
			}) as SchemaChain<Value, Record<never, never>, Async>
		return new Schema<Value, Factories, Async>(use, {
			availableUses: { ...availableUses },
			uses: [],
			async: use.async,
		}) as SchemaChain<Value, Factories, Async>
	}

	override get async(): Async {
		return this.#state.async
	}
	override compile(): ValidatorFn<Value, Async> {
		return this.#state.validate
	}

	chain<Name extends keyof Factories & string, OtherAsync extends boolean>(
		name: Name,
		use: Use<Value, OtherAsync>,
	): SchemaChain<Value, Omit<Factories, Name>, MergeAsync<Async, OtherAsync>> {
		if (!Object.hasOwn(this.#state.availableUses, name)) throw new Error(`Use ${name} is not available`)
		if (use.type !== name) throw new Error(`Use ${use.type} does not match ${name}`)
		const availableUses = { ...this.#state.availableUses }
		delete availableUses[name]
		return new Schema<Value, Omit<Factories, Name>, MergeAsync<Async, OtherAsync>>(this, {
			availableUses,
			uses: [...this.#state.uses, use],
			async: (this.async || use.async) as MergeAsync<Async, OtherAsync>,
		}) as SchemaChain<Value, Omit<Factories, Name>, MergeAsync<Async, OtherAsync>>
	}

	#run<Mode extends boolean>(
		value: unknown,
		ctx: ValidationContext<Mode>,
	): Mode extends true ? Promise<ValidationResult<Value>> : ValidationResult<Value> {
		return ctx.map<ValidationResult<Value>, ValidationResult<Value>>(super.compile()(value, ctx), (base) => {
			let current: Value
			switch (base.valid) {
				case false:
					return ctx.invalid(base.error.errors)
				case true:
					current = base.value
					break
				default:
					throw new Error('Invalid Schema validator result')
			}
			const errors: ValidationPathError[] = []
			let failed = false
			const completed = this.#state.uses.reduce(
				(previous, use) =>
					ctx.map<void, void>(previous, () =>
						ctx.map<ValidationResult<Value>, void>(use.compile()(current, ctx), (result) => {
							switch (result.valid) {
								case false:
									failed = true
									errors.push(...result.error.errors)
									break
								case true:
									current = result.value
									break
								default:
									throw new Error('Invalid Use validator result')
							}
						}),
					),
				ctx.map<void, void>(undefined, () => undefined),
			)
			return ctx.map<void, ValidationResult<Value>>(completed, () =>
				failed ? ctx.invalid(errors) : ctx.valid(current),
			)
		})
	}

	validate: [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never = ((value: unknown) => {
		if (this.async) throw new Error('Cannot synchronously validate an asynchronous Schema')
		return this.#run(value, new ValidationContext(false))
	}) as [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never

	assert: [Async] extends [false] ? (value: unknown) => Value : never = ((value: unknown) => {
		const result = this.validate(value)
		if (result.valid) return result.value
		throw result.error
	}) as [Async] extends [false] ? (value: unknown) => Value : never

	async validateAsync(value: unknown): Promise<ValidationResult<Value>> {
		return this.#run(value, new ValidationContext(true))
	}
	async assertAsync(value: unknown): Promise<Value> {
		const result = await this.validateAsync(value)
		if (result.valid) return result.value
		throw result.error
	}

	override metadata(metadata: Metadata): SchemaChain<Value, Factories, Async> {
		return new Schema<Value, Factories, Async>(super.metadata(metadata), this.#state) as SchemaChain<
			Value,
			Factories,
			Async
		>
	}

	override describe(): SchemaDescription {
		const uses = this.#state.uses.map((use) => use.describe())
		return { ...super.describe(), ...(uses.length === 0 ? {} : { uses }) }
	}
}
