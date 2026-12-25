export type ValidationPath = (string | number)[]
export type ValidationPathError = Readonly<{ path: ValidationPath; messages: string[] }>

export class ValidationError extends Error {
	readonly #errors: ReadonlyArray<ValidationPathError>

	constructor(errors: ReadonlyArray<ValidationPathError>) {
		super('Validation failed')
		this.#errors = errors
	}

	get errors(): ReadonlyArray<ValidationPathError> {
		return this.#errors
	}
}

export type ValidationResult<Value> = { valid: true; value: Value } | { valid: false; error: ValidationError }

export type Runnable<Value, Async extends boolean> = {
	readonly async: Async
	validate: [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never
	assert: [Async] extends [false] ? (value: unknown) => Value : never
	validateAsync(value: unknown): Promise<ValidationResult<Value>>
	assertAsync(value: unknown): Promise<Value>
}

export type ValidatorFn<Value, Async extends boolean> = <Mode extends boolean>(
	value: unknown,
	ctx: ValidationContext<Mode>,
) =>
	| ValidationResult<Value>
	| (Async extends true ? PromiseLike<ValidationResult<Value>> : never)
	| (Mode extends true ? Promise<ValidationResult<Value>> : ValidationResult<Value>)

export class Validator<Value, Args extends unknown[], Async extends boolean> {
	readonly #compile: (...args: Args) => ValidatorFn<Value, Async>
	readonly #async: Async

	constructor(compile: (...args: Args) => ValidatorFn<Value, Async>, async: Async) {
		this.#compile = compile
		this.#async = async
	}

	get async(): Async {
		return this.#async
	}

	compile(...args: Args): ValidatorFn<Value, Async> {
		return this.#compile(...args)
	}
}

export class ValidationContext<Mode extends boolean> {
	readonly #mode: Mode

	constructor(mode: Mode) {
		this.#mode = mode
	}

	run<Value, Async extends boolean>(
		child: Runnable<Value, Async>,
		value: unknown,
	): Mode extends true ? Promise<ValidationResult<Value>> : ValidationResult<Value> {
		if (this.#mode)
			return Promise.resolve().then(() => child.validateAsync(value)) as Mode extends true
				? Promise<ValidationResult<Value>>
				: ValidationResult<Value>
		if (child.async) throw new Error('Cannot synchronously run an asynchronous child')
		return (child.validate as (value: unknown) => ValidationResult<Value>)(value) as Mode extends true
			? Promise<ValidationResult<Value>>
			: ValidationResult<Value>
	}

	map<Input, Output>(
		value: Input | PromiseLike<Input>,
		apply: (value: Input) => Output | PromiseLike<Output>,
	): Mode extends true ? Promise<Output> : Output {
		if (this.#mode) return Promise.resolve(value).then(apply) as Mode extends true ? Promise<Output> : Output
		return this.#now(apply(this.#now(value))) as Mode extends true ? Promise<Output> : Output
	}

	#now<Value>(value: Value | PromiseLike<Value>): Value {
		if (
			value !== null &&
			(typeof value === 'object' || typeof value === 'function') &&
			'then' in value &&
			typeof value.then === 'function'
		) {
			void Promise.resolve(value).catch(() => undefined)
			throw new Error('Synchronous validator returned a thenable')
		}
		return value as Value
	}

	valid<Value>(value: Value): Extract<ValidationResult<Value>, { valid: true }> {
		return { valid: true, value }
	}

	invalid(errors: ReadonlyArray<ValidationPathError>): Extract<ValidationResult<never>, { valid: false }> {
		const byPath = new Map<string, ValidationPathError>()
		for (const error of errors) {
			const key = JSON.stringify(error.path)
			const existing = byPath.get(key)
			if (existing === undefined) byPath.set(key, { path: [...error.path], messages: [...error.messages] })
			else existing.messages.push(...error.messages)
		}

		return { valid: false, error: new ValidationError([...byPath.values()]) }
	}
}
