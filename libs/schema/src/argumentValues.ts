export type ArgumentValues<Args extends unknown[]> = { [Index in keyof Args]: ArgumentValue<Args[Index], unknown> }

export class ArgumentValue<Value, Description> {
	readonly #value: Value
	readonly #valueDescriptor: (value: Value) => Description
	constructor(value: Value, valueDescriptor: (value: Value) => Description) {
		this.#value = value
		this.#valueDescriptor = valueDescriptor
	}

	get value(): Value {
		return this.#value
	}

	describe() {
		return this.#valueDescriptor(this.#value)
	}
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('retains the original value without invoking its describer', () => {
		const value = { text: 'raw' }
		let calls = 0
		const bound = new ArgumentValue(value, (value) => {
			calls += 1
			return value.text
		})
		expect(bound.value).toBe(value)
		expect(calls).toBe(0)
	})

	it('invokes the describer with the retained value on every description', () => {
		const value = { text: 'raw' }
		const received: (typeof value)[] = []
		const bound = new ArgumentValue(value, (value) => {
			received.push(value)
			return { text: value.text }
		})
		const first = bound.describe()
		const second = bound.describe()
		expect(first).toEqual({ text: 'raw' })
		expect(second).toEqual(first)
		expect(second).not.toBe(first)
		expect(received).toEqual([value, value])
		for (const receivedValue of received) expect(receivedValue).toBe(value)
	})

	it('propagates describer failures without changing its retained value', () => {
		const failure = new Error('Cannot describe')
		let calls = 0
		const bound = new ArgumentValue('raw', () => {
			calls += 1
			throw failure
		})
		expect(() => bound.describe()).toThrow(failure)
		expect(calls).toBe(1)
		expect(bound.value).toBe('raw')
	})
}
