import type { Order, OrderFn } from './order'

export class Bound<Value> {
	readonly #definition

	private constructor(definition: { value: Value; inclusive: boolean }) {
		this.#definition = { ...definition }
	}

	static from<Value>(definition: { value: Value; inclusive: boolean }): Bound<Value> {
		return new Bound(definition)
	}

	get value(): Value {
		return this.#definition.value
	}

	get inclusive(): boolean {
		return this.#definition.inclusive
	}

	compare(other: Bound<Value>, order: OrderFn<Value>): Order {
		const result = order(this.#definition.value, other.#definition.value)
		switch (result) {
			case -1:
			case 0:
			case 1:
				return result
			default:
				throw new Error('Invalid ordering result')
		}
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const order = (left: number, right: number): -1 | 0 | 1 => {
		if (left < right) return -1
		if (left > right) return 1
		if (left === right) return 0
		throw new Error('Numbers are unordered')
	}

	it('snapshots typed endpoint data behind read-only state', () => {
		const definition = { value: 3, inclusive: true }
		const bound = Bound.from(definition)
		expectTypeOf<typeof bound>().toEqualTypeOf<Bound<number>>()
		definition.value = 4
		definition.inclusive = false
		expect(bound.value).toBe(3)
		expect(bound.inclusive).toBe(true)
		expect(Reflect.set(bound, 'value', 5)).toBe(false)
		expect(Reflect.set(bound, 'inclusive', false)).toBe(false)
	})

	it('compares endpoint positions rather than restriction strength', () => {
		const bound = Bound.from({ value: 3, inclusive: true })
		expect(bound.compare(Bound.from({ value: 2, inclusive: true }), order)).toBe(1)
		expect(bound.compare(Bound.from({ value: 3, inclusive: true }), order)).toBe(0)
		expect(bound.compare(Bound.from({ value: 4, inclusive: true }), order)).toBe(-1)
	})

	it('does not interpret inclusivity when comparing equal positions', () => {
		const included = Bound.from({ value: 3, inclusive: true })
		const excluded = Bound.from({ value: 3, inclusive: false })
		expect(included.compare(excluded, order)).toBe(0)
		expect(excluded.compare(included, order)).toBe(0)
	})

	it('uses the supplied ordering for endpoint positions', () => {
		const reverse = (left: number, right: number) => order(right, left)
		const bound = Bound.from({ value: 3, inclusive: false })
		expect(bound.compare(Bound.from({ value: 4, inclusive: true }), reverse)).toBe(1)
		expect(bound.compare(Bound.from({ value: 2, inclusive: true }), reverse)).toBe(-1)
	})

	it('retains endpoint references and supports authored record ordering', () => {
		const value = { rank: 3 }
		const bound = Bound.from({ value, inclusive: true })
		const orderRanks = (left: { rank: number }, right: { rank: number }) => order(left.rank, right.rank)
		expect(bound.value).toBe(value)
		expect(bound.compare(Bound.from({ value: { rank: 4 }, inclusive: false }), orderRanks)).toBe(-1)
	})

	it('propagates ordering failures without changing endpoint data', () => {
		const failure = new Error('Ordering failed')
		const failing = (): never => {
			throw failure
		}
		const bound = Bound.from({ value: 3, inclusive: true })
		expect(() => bound.compare(Bound.from({ value: 4, inclusive: false }), failing)).toThrow(failure)
		expect(bound.value).toBe(3)
		expect(bound.inclusive).toBe(true)
	})

	it('rejects impossible ordering results from untyped callbacks', () => {
		const bound = Bound.from({ value: 3, inclusive: true })
		const forged = (() => 2) as unknown as (left: number, right: number) => -1 | 0 | 1
		expect(() => bound.compare(Bound.from({ value: 4, inclusive: true }), forged)).toThrow(
			/Invalid ordering result/,
		)
	})
}
