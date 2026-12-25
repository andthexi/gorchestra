import { type ArgumentValue } from './argumentValues.js'
import { type Metadata } from './utils.js'
import {
	ValidationContext,
	type Runnable,
	type ValidationError,
	type ValidationResult,
	type Validator,
	type ValidatorFn,
} from './validators.js'

type AppliedRuleDescription = { type: string; arguments?: unknown[] }

export type SchemaDescription = Metadata & AppliedRuleDescription & { rules?: AppliedRuleDescription[] }

export type RuleFactories<Value> = Record<
	string,
	(
		...args: never[]
	) =>
		| Schema<Value, Record<never, never>, false>
		| Schema<Value, Record<never, never>, true>
		| Schema<Value, Record<never, never>, boolean>
>

export type SchemaFactory<
	Value,
	Args extends unknown[],
	Async extends boolean,
	Rules extends RuleFactories<Value> = Record<never, never>,
> = (...args: Args) => SchemaChain<Value, Rules, Async>

export type SchemaValue<Instance> = Instance extends Schema<infer Value, infer _Rules, infer _Async> ? Value : never
export type SchemaRules<Instance> = Instance extends Schema<infer _Value, infer Rules, infer _Async> ? Rules : never

type State<Value, Rules, Async extends boolean> = {
	type: string
	arguments: readonly ArgumentValue<unknown>[]
	validate: ValidatorFn<Value, boolean>
	rules: Rules
	applications: readonly Schema<Value, Record<never, never>, boolean>[]
	metadata: Metadata
	async: Async
}

function mergeErrors(errors: readonly ValidationError[]): ValidationError[] {
	const byPath = new Map<string, ValidationError>()
	for (const error of errors) {
		const key = JSON.stringify(error.path)
		const existing = byPath.get(key)
		if (existing === undefined) byPath.set(key, { path: [...error.path], messages: [...error.messages] })
		else existing.messages.push(...error.messages)
	}
	return [...byPath.values()]
}

export type SchemaChain<Value, Rules extends RuleFactories<Value>, Async extends boolean> = Schema<
	Value,
	Rules,
	Async
> & {
	[Name in keyof Rules]: (
		...args: Parameters<Rules[Name]>
	) => SchemaChain<
		Value,
		Omit<Rules, Name>,
		[Async] extends [true]
			? true
			: [ReturnType<Rules[Name]>['async']] extends [true]
				? true
				: [Async | ReturnType<Rules[Name]>['async']] extends [false]
					? false
					: boolean
	>
}

export class Schema<Value, Rules extends RuleFactories<Value>, Async extends boolean> implements Runnable<
	Value,
	Async
> {
	readonly #state: State<Value, Rules, Async>

	protected constructor(state: State<Value, Rules, Async>) {
		this.#state = state
		const rules: Readonly<RuleFactories<Value>> = state.rules
		for (const [name, factory] of Object.entries(rules)) {
			if (name in this) throw new Error(`Rule ${name} collides with a Schema member`)
			Object.defineProperty(this, name, {
				enumerable: true,
				value: (...args: unknown[]) => {
					const application = factory(...(args as never[])) as Schema<Value, Record<never, never>, boolean>
					const remaining: RuleFactories<Value> = { ...this.#state.rules }
					delete remaining[name]
					return new Schema<Value, typeof remaining, boolean>({
						...this.#state,
						rules: remaining,
						async: this.#state.async || application.async,
						applications: [...this.#state.applications, application],
					})
				},
			})
		}
	}

	static from<Value, Args extends unknown[], Async extends boolean, Rules extends RuleFactories<Value>>(definition: {
		type: string
		validator: Validator<Value, Args, Async>
		arguments: { [Index in keyof Args]: ArgumentValue<Args[Index]> }
		rules: Rules
	}): SchemaChain<Value, Rules, Async> {
		const args = [...definition.arguments]
		return new Schema<Value, Rules, Async>({
			type: definition.type,
			arguments: args,
			validate: definition.validator.compile(...(args.map((argument) => argument.value) as Args)),
			rules: { ...definition.rules },
			applications: [],
			metadata: {},
			async: definition.validator.async,
		}) as SchemaChain<Value, Rules, Async>
	}

	get async(): Async {
		return this.#state.async
	}

	validate: [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never = ((value: unknown) => {
		if (this.#state.async) throw new Error('Cannot synchronously validate an asynchronous Schema')
		const ctx = new ValidationContext(false)
		const returned = this.#state.validate(value, ctx)
		if ('then' in returned && typeof returned.then === 'function') {
			void Promise.resolve(returned).catch(() => undefined)
			throw new Error('Synchronous Schema validator returned a thenable')
		}
		const base = returned as ValidationResult<Value>
		let currentValue: Value
		switch (base.valid) {
			case false:
				return ctx.invalid(mergeErrors(base.errors))
			case true:
				currentValue = base.value
				break
			default:
				throw new Error('Invalid Schema validator result')
		}
		const errors: ValidationError[] = []
		let failed = false
		for (const application of this.#state.applications) {
			const result = ctx.run(application, currentValue)
			switch (result.valid) {
				case false:
					failed = true
					errors.push(...result.errors)
					break
				case true:
					currentValue = result.value
					break
				default:
					throw new Error('Invalid Rule validator result')
			}
		}
		return failed ? ctx.invalid(mergeErrors(errors)) : ctx.valid(currentValue)
	}) as [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never

	async validateAsync(value: unknown): Promise<ValidationResult<Value>> {
		const ctx = new ValidationContext(true)
		const base = await this.#state.validate(value, ctx)
		let currentValue: Value
		switch (base.valid) {
			case false:
				return ctx.invalid(mergeErrors(base.errors))
			case true:
				currentValue = base.value
				break
			default:
				throw new Error('Invalid Schema validator result')
		}
		const errors: ValidationError[] = []
		let failed = false
		for (const application of this.#state.applications) {
			const result = await ctx.run(application, currentValue)
			switch (result.valid) {
				case false:
					failed = true
					errors.push(...result.errors)
					break
				case true:
					currentValue = result.value
					break
				default:
					throw new Error('Invalid Rule validator result')
			}
		}
		return failed ? ctx.invalid(mergeErrors(errors)) : ctx.valid(currentValue)
	}

	metadata(metadata: Metadata): SchemaChain<Value, Rules, Async> {
		return new Schema<Value, Rules, Async>({
			...this.#state,
			metadata: { ...this.#state.metadata, ...metadata },
		}) as SchemaChain<Value, Rules, Async>
	}

	describe(): SchemaDescription {
		const rules = this.#state.applications.map((application) => application.describe())
		return {
			type: this.#state.type,
			...(this.#state.arguments.length === 0
				? {}
				: { arguments: this.#state.arguments.map((argValue) => argValue.describe()) }),
			...(rules.length === 0 ? {} : { rules }),
			...this.#state.metadata,
		}
	}
}
