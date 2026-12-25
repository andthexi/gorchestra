export type ValidationPath = (string | number)[]
export type ValidationError = { path: ValidationPath; messages: string[] }
export type ValidationResult<Value> = { valid: true; value: Value } | { valid: false; errors: ValidationError[] }

export type Runnable<Value, Async extends boolean> = {
	readonly async: Async
	validate: [Async] extends [false] ? (value: unknown) => ValidationResult<Value> : never
	validateAsync(value: unknown): Promise<ValidationResult<Value>>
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

	valid<Value>(value: Value): Extract<ValidationResult<Value>, { valid: true }> {
		return { valid: true, value }
	}

	invalid(errors: ValidationError[]): Extract<ValidationResult<never>, { valid: false }> {
		return { valid: false, errors }
	}
}
