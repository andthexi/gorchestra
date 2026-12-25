import { type ArgumentValue } from './argumentValues.js'
import type { TypeApplication } from './types.js'
import { type Metadata } from './utils.js'
import {
	ValidationContext,
	type Runnable,
	type ValidationPathError,
	type ValidationResult,
	type Validator,
	type ValidatorFn,
} from './validators.js'

export type SchemaDescription = Metadata & TypeApplication

export type RuleFactories<Value> = Record<
	string,
	(
		...args: never[]
	) =>
		| Schema<Value, Record<never, never>, false>
		| Schema<Value, Record<never, never>, true>
		| Schema<Value, Record<never, never>, boolean>
>
export type SchemaAuthoring = RuleFactories<unknown>[string]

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
	arguments: readonly ArgumentValue<unknown, unknown>[]
	validate: ValidatorFn<Value, boolean>
	rules: Rules
	applications: readonly Schema<Value, Record<never, never>, boolean>[]
	metadata: Metadata
	async: Async
}

type IsAnyTrue<Bool1 extends boolean, Bool2 extends boolean> = [Bool1] extends [true]
	? true
	: [Bool2] extends [true]
		? true
		: false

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
				value: (...args: unknown[]) => this.chain(name, factory(...(args as never[]))),
			})
		}
	}

	chain<Name extends keyof Rules & string, Async2 extends boolean>(
		name: Name,
		schema: Schema<Value, RuleFactories<Value>, Async2>,
	) {
		const rules = { ...this.#state.rules }
		delete rules[name]
		return new Schema<Value, Omit<Rules, Name>, IsAnyTrue<Async, Async2>>({
			...this.#state,
			rules,
			async: (this.#state.async || schema.async) as IsAnyTrue<Async, Async2>,
			applications: [...this.#state.applications, schema],
		})
	}

	static from<Value, Args extends unknown[], Async extends boolean, Rules extends RuleFactories<Value>>(definition: {
		type: string
		validator: Validator<Value, Args, Async>
		arguments: { [Index in keyof Args]: ArgumentValue<Args[Index], unknown> }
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
				return ctx.invalid(base.error.errors)
			case true:
				currentValue = base.value
				break
			default:
				throw new Error('Invalid Schema validator result')
		}
		const errors: ValidationPathError[] = []
		let failed = false
		for (const application of this.#state.applications) {
			const result = ctx.run(application, currentValue)
			switch (result.valid) {
				case false:
					failed = true
					errors.push(...result.error.errors)
					break
				case true:
					currentValue = result.value
					break
				default:
					throw new Error('Invalid Rule validator result')
			}
		}
		return failed ? ctx.invalid(errors) : ctx.valid(currentValue)
	}) as [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never

	assert: [Async] extends [false] ? (value: unknown) => Value : never = ((value: unknown) => {
		const result = this.validate(value)
		if (result.valid) return result.value
		throw result.error
	}) as [Async] extends [false] ? (value: unknown) => Value : never

	async validateAsync(value: unknown): Promise<ValidationResult<Value>> {
		const ctx = new ValidationContext(true)
		const base = await this.#state.validate(value, ctx)
		let currentValue: Value
		switch (base.valid) {
			case false:
				return ctx.invalid(base.error.errors)
			case true:
				currentValue = base.value
				break
			default:
				throw new Error('Invalid Schema validator result')
		}
		const errors: ValidationPathError[] = []
		let failed = false
		for (const application of this.#state.applications) {
			const result = await ctx.run(application, currentValue)
			switch (result.valid) {
				case false:
					failed = true
					errors.push(...result.error.errors)
					break
				case true:
					currentValue = result.value
					break
				default:
					throw new Error('Invalid Rule validator result')
			}
		}
		return failed ? ctx.invalid(errors) : ctx.valid(currentValue)
	}

	assertAsync(value: unknown): Promise<Value> {
		return this.validateAsync(value).then((result) => {
			if (result.valid) return result.value
			throw result.error
		})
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
