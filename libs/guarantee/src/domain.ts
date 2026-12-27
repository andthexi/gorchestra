import { Interval } from './interval.js'
import type { Order, OrderFn } from './order.js'

export class Domain<Value> {
	readonly #definition

	private constructor(definition: {
		order: OrderFn<Value>
		intervals: readonly Interval<Value>[]
		contains: (value: Value) => boolean
		isEmpty: () => 'proven' | 'disproven' | 'unknown'
		intersect: (other: Domain<Value>) => Domain<Value>
		isSubsetOf: (other: Domain<Value>) => 'proven' | 'disproven' | 'unknown'
	}) {
		this.#definition = { ...definition }
	}

	static from<Value>(definition: { order: OrderFn<Value>; intervals: readonly Interval<Value>[] }): Domain<Value> {
		const { order } = definition
		const intervals = [...definition.intervals]
		const isEmpty = (): 'proven' | 'disproven' | 'unknown' => {
			let result: 'proven' | 'unknown' = 'proven'
			for (const interval of intervals) {
				switch (interval.isEmpty()) {
					case 'disproven':
						return 'disproven'
					case 'unknown':
						result = 'unknown'
						break
					case 'proven':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
			}
			return result
		}
		return new Domain({
			order,
			intervals,
			contains: (value) => intervals.some((interval) => interval.contains(value)),
			isEmpty,
			intersect: (other) => {
				switch (isEmpty()) {
					case 'proven':
						return Domain.empty(order)
					case 'disproven':
					case 'unknown':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
				switch (other.isEmpty()) {
					case 'proven':
						return Domain.empty(order)
					case 'disproven':
					case 'unknown':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
				const intersections: Interval<Value>[] = []
				for (const interval of intervals)
					for (const required of other.#definition.intervals) intersections.push(interval.intersect(required))
				return Domain.from({ order, intervals: intersections })
			},
			isSubsetOf: (other) => {
				switch (isEmpty()) {
					case 'proven':
						return 'proven'
					case 'disproven':
					case 'unknown':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
				let remaining = [...intervals]
				for (const required of other.#definition.intervals) {
					const next: Interval<Value>[] = []
					for (const interval of remaining) next.push(...interval.subtract(required))
					remaining = next
					if (remaining.length === 0) return 'proven'
				}
				return Domain.from({ order, intervals: remaining }).isEmpty()
			},
		})
	}

	static empty<Value>(order: OrderFn<Value>): Domain<Value> {
		return new Domain({
			order,
			intervals: [],
			contains: () => false,
			isEmpty: () => 'proven',
			intersect: () => Domain.empty(order),
			isSubsetOf: () => 'proven',
		})
	}

	get order(): OrderFn<Value> {
		return this.#definition.order
	}

	contains(value: Value): boolean {
		return this.#definition.contains(value)
	}
	isEmpty(): 'proven' | 'disproven' | 'unknown' {
		return this.#definition.isEmpty()
	}
	intersect(other: Domain<Value>): Domain<Value> {
		return this.#definition.intersect(other)
	}
	isSubsetOf(other: Domain<Value>): 'proven' | 'disproven' | 'unknown' {
		return this.#definition.isSubsetOf(other)
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { Bound } = await import('./bound.js')
	const order = (left: number, right: number): Order => {
		if (left < right) return -1
		if (left > right) return 1
		if (left === right) return 0
		throw new Error('Numbers are unordered')
	}
	const span = (start: number, end: number, startInclusive = true, endInclusive = true) =>
		Interval.from({
			order,
			start: Bound.from({ value: start, inclusive: startInclusive }),
			end: Bound.from({ value: end, inclusive: endInclusive }),
		})
	const domain = (...intervals: Interval<number>[]) => Domain.from({ order, intervals })

	it('owns union membership without filling holes between point intervals', () => {
		const members = domain(Interval.point(3, order), Interval.point(5, order))
		expectTypeOf<typeof members>().toEqualTypeOf<Domain<number>>()
		expect(members.order).toBe(order)
		expect(Reflect.set(members, 'order', () => 0)).toBe(false)
		expectTypeOf<typeof members.isSubsetOf>().returns.toEqualTypeOf<'proven' | 'disproven' | 'unknown'>()
		expect(members.contains(3)).toBe(true)
		expect(members.contains(5)).toBe(true)
		expect(members.contains(4)).toBe(false)
		expect(members.isEmpty()).toBe('disproven')
	})

	it('preserves disjoint and overlapping interval membership', () => {
		const ranges = domain(span(0, 4, true, false), span(8, 12, false, true), span(10, 15))
		expect(ranges.contains(2)).toBe(true)
		expect(ranges.contains(6)).toBe(false)
		expect(ranges.contains(8)).toBe(false)
		expect(ranges.contains(11)).toBe(true)
		expect(ranges.contains(15)).toBe(true)
	})

	it('distinguishes empty unions from unresolved and proven nonempty constituents', () => {
		const gap = span(3, 4, false, false)
		expect(domain().isEmpty()).toBe('proven')
		expect(domain(Interval.empty(order), span(5, 3)).isEmpty()).toBe('proven')
		expect(domain(Interval.empty(order), gap).isEmpty()).toBe('unknown')
		expect(domain(gap, Interval.point(7, order)).isEmpty()).toBe('disproven')
	})

	it('supplies empty variant behavior without invoking ordering or child membership', () => {
		const unused = (): never => {
			throw new Error('Ordering must not run')
		}
		const empty = Domain.empty<number>(unused)
		const point = Domain.from({ order: unused, intervals: [Interval.point<number>(3, unused)] })
		expect(empty.contains(3)).toBe(false)
		expect(empty.isEmpty()).toBe('proven')
		expect(empty.intersect(point).isEmpty()).toBe('proven')
		expect(empty.isSubsetOf(point)).toBe('proven')
	})

	it('snapshots the supplied interval list', () => {
		const intervals = [Interval.point(3, order)]
		const members = Domain.from({ order, intervals })
		intervals[0] = Interval.point(5, order)
		intervals.push(Interval.point(7, order))
		expect(members.contains(3)).toBe(true)
		expect(members.contains(5)).toBe(false)
		expect(members.contains(7)).toBe(false)
	})

	it('accepts compatible child orderings without asserting function identity', () => {
		let calls = 0
		const equivalent = (left: number, right: number) => {
			calls += 1
			return order(left, right)
		}
		const members = Domain.from({ order, intervals: [Interval.point(1, order), Interval.point(3, equivalent)] })
		expect(calls).toBe(0)
		expect(members.contains(3)).toBe(true)
		expect(calls).toBeGreaterThan(0)
	})

	it('trusts compatible ordering semantics during binary operations', () => {
		const equivalent = (left: number, right: number) => order(left, right)
		const left = domain(Interval.point(3, order))
		const right = Domain.from({ order: equivalent, intervals: [Interval.point(3, equivalent)] })
		expect(left.intersect(right).contains(3)).toBe(true)
		expect(left.isSubsetOf(right)).toBe('proven')
		expect(Domain.empty(order).isSubsetOf(right)).toBe('proven')
	})

	it('intersects unions pairwise and leaves both operands unchanged', () => {
		const left = domain(span(0, 4), span(8, 12))
		const right = domain(span(2, 10))
		const common = left.intersect(right)
		expect(common).not.toBe(left)
		expect(common).not.toBe(right)
		expect(common.contains(3)).toBe(true)
		expect(common.contains(9)).toBe(true)
		expect(common.contains(1)).toBe(false)
		expect(common.contains(6)).toBe(false)
		expect(common.contains(11)).toBe(false)
		expect(left.contains(1)).toBe(true)
		expect(right.contains(6)).toBe(true)
	})

	it('handles empty and disjoint union intersections', () => {
		const source = domain(span(0, 4))
		expect(source.intersect(domain(span(8, 12))).isEmpty()).toBe('proven')
		expect(source.intersect(Domain.empty(order)).isEmpty()).toBe('proven')
		expect(Domain.empty(order).intersect(source).isEmpty()).toBe('proven')
	})

	it('proves collective coverage when no single required interval covers the source', () => {
		const source = domain(span(0, 10))
		const left = span(0, 5)
		const right = span(5, 10)
		expect(span(0, 10).isSubsetOf(left)).toBe('disproven')
		expect(span(0, 10).isSubsetOf(right)).toBe('disproven')
		expect(source.isSubsetOf(domain(left, right))).toBe('proven')
		expect(source.isSubsetOf(domain(right, left))).toBe('proven')
	})

	it('detects a missing joining point and accepts coverage when either side includes it', () => {
		const source = domain(span(0, 10))
		expect(source.isSubsetOf(domain(span(0, 5, true, false), span(5, 10, false, true)))).toBe('disproven')
		expect(source.isSubsetOf(domain(span(0, 5, true, false), span(5, 10)))).toBe('proven')
		expect(source.isSubsetOf(domain(span(0, 5), span(5, 10, false, true)))).toBe('proven')
	})

	it('requires coverage of every source interval, not just some overlapping member', () => {
		const source = domain(Interval.point(3, order), Interval.point(5, order))
		expect(source.isSubsetOf(domain(span(0, 10)))).toBe('proven')
		expect(source.isSubsetOf(domain(Interval.point(3, order)))).toBe('disproven')
	})

	it('keeps unresolved residual gaps unknown instead of treating failed cut coverage as disproof', () => {
		const open = domain(span(1, 3, false, false))
		const point = domain(Interval.point(2, order))
		expect(open.isSubsetOf(point)).toBe('unknown')
		expect(point.isSubsetOf(open)).toBe('proven')
		expect(open.isSubsetOf(Domain.empty(order))).toBe('unknown')
	})

	it('distinguishes finite-point inclusion, range inclusion, uncertainty, and unbounded counterexamples', () => {
		const required = domain(Interval.from({ order, end: Bound.from({ value: 10, inclusive: false }) }))
		expect(domain(Interval.point(3, order)).isSubsetOf(required)).toBe('proven')
		expect(
			domain(Interval.from({ order, end: Bound.from({ value: 4, inclusive: false }) })).isSubsetOf(required),
		).toBe('proven')
		expect(
			domain(Interval.from({ order, start: Bound.from({ value: 12, inclusive: false }) })).isSubsetOf(required),
		).toBe('unknown')
		expect(domain(Interval.from({ order })).isSubsetOf(required)).toBe('disproven')
	})

	it('does not change union semantics for duplicate intervals or redundant coverage', () => {
		const part = span(0, 10)
		const source = domain(part, part)
		expect(source.isSubsetOf(domain(span(0, 5), span(5, 10), part))).toBe('proven')
		expect(source.contains(5)).toBe(true)
	})

	it('preserves explicit emptiness and nonempty counterexamples in inclusion checks', () => {
		const empty = Domain.empty(order)
		const point = domain(Interval.point(3, order))
		expect(empty.isSubsetOf(point)).toBe('proven')
		expect(point.isSubsetOf(empty)).toBe('disproven')
		expect(empty.isSubsetOf(empty)).toBe('proven')
	})

	it('propagates child analysis failures rather than inventing an unknown proof', () => {
		const failure = new Error('Ordering failed')
		const failing = (): never => {
			throw failure
		}
		const interval = Interval.from({
			order: failing,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 3, inclusive: true }),
		})
		const source = Domain.from({ order: failing, intervals: [interval] })
		expect(() => source.contains(2)).toThrow(failure)
		expect(() => source.isEmpty()).toThrow(failure)
		expect(() => source.isSubsetOf(Domain.empty(failing))).toThrow(failure)
	})
}
