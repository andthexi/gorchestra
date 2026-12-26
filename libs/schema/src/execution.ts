export class ExecutionContext<Mode extends boolean> {
	readonly #mode: Mode

	constructor(mode: Mode) {
		this.#mode = mode
	}

	get mode(): Mode {
		return this.#mode
	}

	execute<Value, Async extends boolean>(
		async: Async,
		operation: () =>
			| Value
			| (Async extends true ? PromiseLike<Value> : never)
			| (Mode extends true ? PromiseLike<Value> : never),
	): Mode extends true ? Promise<Value> : Value {
		if (this.#mode) return Promise.resolve().then(operation) as Mode extends true ? Promise<Value> : Value
		if (async) throw new Error('Cannot synchronously execute an asynchronous operation')
		return this.#now(operation()) as Mode extends true ? Promise<Value> : Value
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
			throw new Error('Synchronous execution returned a thenable')
		}
		return value as Value
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest

	it('rejects declared async work before invoking the operation or creating its Promise', () => {
		let invoked = false
		const ctx = new ExecutionContext(false)
		expect(() =>
			ctx.execute(true, () => {
				invoked = true
				return Promise.resolve(true)
			}),
		).toThrow(/asynchronous operation/)
		expect(invoked).toBe(false)
		expect(ctx.mode).toBe(false)
	})

	it('maps and executes synchronous values without wrapping them in Promises', () => {
		const ctx = new ExecutionContext(false)
		const result = ctx.execute(false, () => ctx.map(21, (value) => value * 2))
		expectTypeOf<typeof result>().toEqualTypeOf<number>()
		expect(result).toBe(42)
	})

	it('enters async mode before invoking either sync or async operations and propagates errors', async () => {
		const ctx = new ExecutionContext(true)
		let invoked = false
		const pending = ctx.execute(false, () => {
			invoked = true
			return 42
		})
		expectTypeOf<typeof pending>().toEqualTypeOf<Promise<number>>()
		expect(invoked).toBe(false)
		expect(await pending).toBe(42)
		expect(await ctx.execute(true, () => Promise.resolve(42))).toBe(42)
		expect(await ctx.map(Promise.resolve(21), (value) => value * 2)).toBe(42)
		const failure = new Error('execution failed')
		await expect(
			ctx.execute(false, () => {
				throw failure
			}),
		).rejects.toBe(failure)
	})

	it('rejects input and output thenables in synchronous mapping without retrying', () => {
		const ctx = new ExecutionContext(false)
		let calls = 0
		expect(() =>
			ctx.map(Promise.resolve(true), () => {
				calls += 1
				return true
			}),
		).toThrow(/thenable/)
		expect(calls).toBe(0)
		expect(() =>
			ctx.map(true, () => {
				calls += 1
				return Promise.resolve(true)
			}),
		).toThrow(/thenable/)
		expect(calls).toBe(1)
	})
}
