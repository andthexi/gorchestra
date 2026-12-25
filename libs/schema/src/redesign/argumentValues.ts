export type ArgumentValues<Args extends unknown[]> = { [Index in keyof Args]: ArgumentValue<Args[Index]> }

export class ArgumentValue<Value> {
	readonly #value: Value
	readonly #valueDescriptor: (value: Value) => unknown
	constructor(value: Value, valueDescriptor: (value: Value) => unknown) {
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
