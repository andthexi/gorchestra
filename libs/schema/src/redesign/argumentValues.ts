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
