import { Bound } from './bound.js'
import type { Order, OrderFn } from './order.js'

export class Interval<Value> {
	readonly #definition

	private constructor(definition: {
		order: OrderFn<Value>
		start: Bound<Value> | undefined
		end: Bound<Value> | undefined
		contains: (value: Value) => boolean
		isEmpty: () => 'proven' | 'disproven' | 'unknown'
		intersect: (other: Interval<Value>) => Interval<Value>
		subtract: (other: Interval<Value>) => readonly Interval<Value>[]
		isSubsetOf: (other: Interval<Value>) => 'proven' | 'disproven' | 'unknown'
	}) {
		this.#definition = { ...definition }
	}

	static from<Value>(definition: {
		order: OrderFn<Value>
		start?: Bound<Value> | undefined
		end?: Bound<Value> | undefined
	}): Interval<Value> {
		const { order, start, end } = definition
		const endpoints: Value[] = []
		if (start !== undefined) endpoints.push(start.value)
		if (end !== undefined) endpoints.push(end.value)
		const contains = (value: Value) => {
			if (start !== undefined) {
				switch (order(value, start.value)) {
					case -1:
						return false
					case 0:
						if (!start.inclusive) return false
						break
					case 1:
						break
					default:
						throw new Error('Invalid ordering result')
				}
			}
			if (end !== undefined) {
				switch (order(value, end.value)) {
					case 1:
						return false
					case 0:
						if (!end.inclusive) return false
						break
					case -1:
						break
					default:
						throw new Error('Invalid ordering result')
				}
			}
			return true
		}
		const compareStart = (left: Bound<Value>, right: Bound<Value>): Order => {
			switch (left.compare(right, order)) {
				case 0:
					if (left.inclusive === right.inclusive) return 0
					return left.inclusive ? -1 : 1
				case -1:
					return -1
				case 1:
					return 1
				default:
					throw new Error('Invalid ordering result')
			}
		}
		const compareEnd = (left: Bound<Value>, right: Bound<Value>): Order => {
			switch (left.compare(right, order)) {
				case 0:
					if (left.inclusive === right.inclusive) return 0
					return left.inclusive ? -1 : 1
				case -1:
					return 1
				case 1:
					return -1
				default:
					throw new Error('Invalid ordering result')
			}
		}
		const isEmpty = (): 'proven' | 'disproven' | 'unknown' => {
			if (start !== undefined && end !== undefined) {
				switch (start.compare(end, order)) {
					case 1:
						return 'proven'
					case 0:
						return start.inclusive && end.inclusive ? 'disproven' : 'proven'
					case -1:
						break
					default:
						throw new Error('Invalid ordering result')
				}
			}
			for (const value of endpoints) if (contains(value)) return 'disproven'
			return 'unknown'
		}
		const intersect = (other: Interval<Value>): Interval<Value> => {
			switch (isEmpty()) {
				case 'proven':
					return Interval.empty(order)
				case 'disproven':
				case 'unknown':
					break
				default:
					throw new Error('Invalid emptiness result')
			}
			switch (other.isEmpty()) {
				case 'proven':
					return Interval.empty(order)
				case 'disproven':
				case 'unknown':
					break
				default:
					throw new Error('Invalid emptiness result')
			}
			let resultStart = start
			let resultEnd = end
			const otherStart = other.#definition.start
			const otherEnd = other.#definition.end
			if (otherStart !== undefined && (resultStart === undefined || compareStart(otherStart, resultStart) > 0))
				resultStart = otherStart
			if (otherEnd !== undefined && (resultEnd === undefined || compareEnd(otherEnd, resultEnd) > 0))
				resultEnd = otherEnd
			return Interval.from({ order, start: resultStart, end: resultEnd })
		}
		return new Interval({
			order,
			start,
			end,
			contains,
			isEmpty,
			intersect,
			subtract: (other) => {
				switch (isEmpty()) {
					case 'proven':
						return []
					case 'disproven':
					case 'unknown':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
				switch (other.isEmpty()) {
					case 'proven':
						return [Interval.from({ order, start, end })]
					case 'disproven':
					case 'unknown':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
				const fragments: Interval<Value>[] = []
				const otherStart = other.#definition.start
				const otherEnd = other.#definition.end
				if (otherStart !== undefined)
					fragments.push(
						intersect(
							Interval.from({
								order,
								end: Bound.from({ value: otherStart.value, inclusive: !otherStart.inclusive }),
							}),
						),
					)
				if (otherEnd !== undefined)
					fragments.push(
						intersect(
							Interval.from({
								order,
								start: Bound.from({ value: otherEnd.value, inclusive: !otherEnd.inclusive }),
							}),
						),
					)
				const remainder: Interval<Value>[] = []
				for (const fragment of fragments) {
					switch (fragment.isEmpty()) {
						case 'proven':
							break
						case 'disproven':
						case 'unknown':
							remainder.push(fragment)
							break
						default:
							throw new Error('Invalid emptiness result')
					}
				}
				return remainder
			},
			isSubsetOf: (other) => {
				const emptiness = isEmpty()
				switch (emptiness) {
					case 'proven':
						return 'proven'
					case 'disproven':
					case 'unknown':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
				switch (other.isEmpty()) {
					case 'proven':
						return emptiness
					case 'disproven':
					case 'unknown':
						break
					default:
						throw new Error('Invalid emptiness result')
				}
				const otherStart = other.#definition.start
				const otherEnd = other.#definition.end
				const startCovered =
					otherStart === undefined || (start !== undefined && compareStart(start, otherStart) >= 0)
				const endCovered = otherEnd === undefined || (end !== undefined && compareEnd(end, otherEnd) >= 0)
				if (startCovered && endCovered) return 'proven'
				const candidates = [...endpoints]
				if (otherStart !== undefined) candidates.push(otherStart.value)
				if (otherEnd !== undefined) candidates.push(otherEnd.value)
				for (const value of candidates) if (contains(value) && !other.contains(value)) return 'disproven'
				return 'unknown'
			},
		})
	}

	static point<Value>(value: NoInfer<Value>, order: OrderFn<Value>): Interval<Value> {
		const endpoint = Bound.from({ value, inclusive: true })
		return new Interval({
			order,
			start: endpoint,
			end: endpoint,
			contains: (candidate) => {
				switch (order(candidate, value)) {
					case 0:
						return true
					case -1:
					case 1:
						return false
					default:
						throw new Error('Invalid ordering result')
				}
			},
			isEmpty: () => 'disproven',
			intersect: (other) => (other.contains(value) ? Interval.point(value, order) : Interval.empty(order)),
			subtract: (other) => (other.contains(value) ? [] : [Interval.point(value, order)]),
			isSubsetOf: (other) => (other.contains(value) ? 'proven' : 'disproven'),
		})
	}

	static empty<Value>(order: OrderFn<Value>): Interval<Value> {
		return new Interval({
			order,
			start: undefined,
			end: undefined,
			contains: () => false,
			isEmpty: () => 'proven',
			intersect: () => Interval.empty(order),
			subtract: () => [],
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
	intersect(other: Interval<Value>): Interval<Value> {
		return this.#definition.intersect(other)
	}
	subtract(other: Interval<Value>): readonly Interval<Value>[] {
		return this.#definition.subtract(other)
	}

	isSubsetOf(other: Interval<Value>): 'proven' | 'disproven' | 'unknown' {
		return this.#definition.isSubsetOf(other)
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const order: OrderFn<number> = (left, right) => {
		if (left < right) return -1
		if (left > right) return 1
		if (left === right) return 0
		throw new Error('Numbers are unordered')
	}

	it('establishes typed intervals without executing the ordering during construction', () => {
		let calls = 0
		const tracked = (left: number, right: number) => {
			calls += 1
			return order(left, right)
		}
		const interval = Interval.from({
			order: tracked,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: true }),
		})
		Interval.point(3, tracked)
		Interval.empty(tracked)
		expectTypeOf<typeof interval>().toEqualTypeOf<Interval<number>>()
		expectTypeOf<typeof interval.isEmpty>().returns.toEqualTypeOf<'proven' | 'disproven' | 'unknown'>()
		expectTypeOf<typeof interval.isSubsetOf>().returns.toEqualTypeOf<'proven' | 'disproven' | 'unknown'>()
		expectTypeOf<typeof interval.subtract>().returns.toEqualTypeOf<readonly Interval<number>[]>()
		expect(interval.order).toBe(tracked)
		expect(calls).toBe(0)
		expect(interval.contains(3)).toBe(true)
	})

	it('uses point and empty variant knowledge without invoking ordering', () => {
		const unused = (): never => {
			throw new Error('Ordering must not run')
		}
		const point = Interval.point<number>(3, unused)
		const empty = Interval.empty<number>(unused)
		expect(point.isEmpty()).toBe('disproven')
		expect(empty.isEmpty()).toBe('proven')
		expect(empty.contains(3)).toBe(false)
		expect(empty.intersect(point).isEmpty()).toBe('proven')
		expect(empty.isSubsetOf(point)).toBe('proven')
		expect(point.isSubsetOf(empty)).toBe('disproven')
	})

	it('requires membership in both bounds of a bounded interval', () => {
		const interval = Interval.from({
			order,
			start: Bound.from({ value: 2, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: false }),
		})
		expect(interval.contains(3)).toBe(true)
		expect(interval.contains(1)).toBe(false)
		expect(interval.contains(5)).toBe(false)
		expect(interval.isEmpty()).toBe('disproven')
	})

	it('owns inclusive and exclusive membership at either endpoint slot', () => {
		const included = Bound.from({ value: 3, inclusive: true })
		const excluded = Bound.from({ value: 3, inclusive: false })
		const includedStart = Interval.from({ order, start: included })
		const excludedStart = Interval.from({ order, start: excluded })
		const includedEnd = Interval.from({ order, end: included })
		const excludedEnd = Interval.from({ order, end: excluded })
		expect(includedStart.contains(2)).toBe(false)
		expect(includedStart.contains(3)).toBe(true)
		expect(includedStart.contains(4)).toBe(true)
		expect(excludedStart.contains(2)).toBe(false)
		expect(excludedStart.contains(3)).toBe(false)
		expect(excludedStart.contains(4)).toBe(true)
		expect(includedEnd.contains(2)).toBe(true)
		expect(includedEnd.contains(3)).toBe(true)
		expect(includedEnd.contains(4)).toBe(false)
		expect(excludedEnd.contains(2)).toBe(true)
		expect(excludedEnd.contains(3)).toBe(false)
		expect(excludedEnd.contains(4)).toBe(false)
	})

	it('selects exclusive coincident endpoints in intersections regardless of operand order', () => {
		const included = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		})
		const excluded = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: false }),
			end: Bound.from({ value: 10, inclusive: false }),
		})
		for (const common of [included.intersect(excluded), excluded.intersect(included)]) {
			expect(common.contains(3)).toBe(false)
			expect(common.contains(5)).toBe(true)
			expect(common.contains(10)).toBe(false)
		}
	})

	it('interprets equal endpoint positions and inclusivity for containment at both slots', () => {
		const includedStart = Interval.from({ order, start: Bound.from({ value: 3, inclusive: true }) })
		const excludedStart = Interval.from({ order, start: Bound.from({ value: 3, inclusive: false }) })
		const includedEnd = Interval.from({ order, end: Bound.from({ value: 10, inclusive: true }) })
		const excludedEnd = Interval.from({ order, end: Bound.from({ value: 10, inclusive: false }) })
		expect(excludedStart.isSubsetOf(includedStart)).toBe('proven')
		expect(includedStart.isSubsetOf(excludedStart)).toBe('disproven')
		expect(excludedEnd.isSubsetOf(includedEnd)).toBe('proven')
		expect(includedEnd.isSubsetOf(excludedEnd)).toBe('disproven')
	})

	it('interprets endpoint position strength according to the start or end slot', () => {
		const startsAtFour = Interval.from({ order, start: Bound.from({ value: 4, inclusive: false }) })
		const endsAtFour = Interval.from({ order, end: Bound.from({ value: 4, inclusive: false }) })
		expect(
			startsAtFour.isSubsetOf(Interval.from({ order, start: Bound.from({ value: 3, inclusive: false }) })),
		).toBe('proven')
		expect(
			startsAtFour.isSubsetOf(Interval.from({ order, start: Bound.from({ value: 5, inclusive: false }) })),
		).toBe('disproven')
		expect(endsAtFour.isSubsetOf(Interval.from({ order, end: Bound.from({ value: 3, inclusive: false }) }))).toBe(
			'disproven',
		)
		expect(endsAtFour.isSubsetOf(Interval.from({ order, end: Bound.from({ value: 5, inclusive: false }) }))).toBe(
			'proven',
		)
	})

	it('supports one-sided and completely unbounded intervals', () => {
		const below = Interval.from({ order, end: Bound.from({ value: 4, inclusive: false }) })
		const above = Interval.from({ order, start: Bound.from({ value: 12, inclusive: false }) })
		const all = Interval.from({ order })
		expect(below.contains(-100)).toBe(true)
		expect(above.contains(13)).toBe(true)
		expect(all.contains(-100)).toBe(true)
		expect(all.contains(100)).toBe(true)
		expect(all.isEmpty()).toBe('unknown')
	})

	it('represents explicit emptiness independently of missing bounds', () => {
		const empty = Interval.empty(order)
		const all = Interval.from({ order })
		expect(empty.contains(3)).toBe(false)
		expect(empty.isEmpty()).toBe('proven')
		expect(empty.isSubsetOf(all)).toBe('proven')
		expect(empty.isSubsetOf(empty)).toBe('proven')
		expect(all.isSubsetOf(empty)).toBe('unknown')
	})

	it('establishes point intervals under the supplied ordering', () => {
		const point = Interval.point(3, order)
		expectTypeOf<typeof point>().toEqualTypeOf<Interval<number>>()
		expect(point.contains(3)).toBe(true)
		expect(point.contains(2)).toBe(false)
		expect(point.contains(4)).toBe(false)
		expect(point.isEmpty()).toBe('disproven')
	})

	it('proves emptiness from crossed bounds or excluded equal endpoints', () => {
		const crossed = Interval.from({
			order,
			start: Bound.from({ value: 5, inclusive: true }),
			end: Bound.from({ value: 3, inclusive: true }),
		})
		const excluded = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: true }),
			end: Bound.from({ value: 3, inclusive: false }),
		})
		expect(crossed.isEmpty()).toBe('proven')
		expect(crossed.contains(4)).toBe(false)
		expect(excluded.isEmpty()).toBe('proven')
		expect(excluded.contains(3)).toBe(false)
	})

	it('leaves endpoint-free gaps unknown instead of assuming density', () => {
		const gap = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: false }),
			end: Bound.from({ value: 4, inclusive: false }),
		})
		expect(gap.isEmpty()).toBe('unknown')
		expect(gap.contains(3.5)).toBe(true)
		expect(gap.isEmpty()).toBe('unknown')
		expect(gap.isSubsetOf(Interval.empty(order))).toBe('unknown')
	})

	it('intersects both sides using the stronger bounds without changing either operand', () => {
		const left = Interval.from({
			order,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: true }),
		})
		const right = Interval.from({
			order,
			start: Bound.from({ value: 2, inclusive: true }),
			end: Bound.from({ value: 4, inclusive: true }),
		})
		const common = left.intersect(right)
		expect(common).not.toBe(left)
		expect(common).not.toBe(right)
		expect(common.contains(3)).toBe(true)
		expect(common.contains(1)).toBe(false)
		expect(common.contains(5)).toBe(false)
		expect(common.isSubsetOf(left)).toBe('proven')
		expect(common.isSubsetOf(right)).toBe('proven')
		expect(left.contains(1)).toBe(true)
		expect(left.contains(5)).toBe(true)
	})

	it('combines opposite one-sided restrictions into a bounded interval', () => {
		const above = Interval.from({ order, start: Bound.from({ value: 1, inclusive: false }) })
		const below = Interval.from({ order, end: Bound.from({ value: 5, inclusive: false }) })
		const common = above.intersect(below)
		expect(common.contains(3)).toBe(true)
		expect(common.contains(0)).toBe(false)
		expect(common.contains(6)).toBe(false)
		expect(common.isSubsetOf(above)).toBe('proven')
		expect(common.isSubsetOf(below)).toBe('proven')
	})

	it('preserves an included touching point and excludes an open touching point in intersections', () => {
		const right = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: true }),
		})
		const closed = Interval.from({
			order,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 3, inclusive: true }),
		})
		const open = Interval.from({
			order,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 3, inclusive: false }),
		})
		expect(closed.intersect(right).contains(3)).toBe(true)
		expect(closed.intersect(right).isEmpty()).toBe('disproven')
		expect(open.intersect(right).isEmpty()).toBe('proven')
	})

	it('handles disjoint and explicitly empty intersection operands', () => {
		const left = Interval.from({
			order,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 2, inclusive: true }),
		})
		const right = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: true }),
			end: Bound.from({ value: 4, inclusive: true }),
		})
		const empty = Interval.empty(order)
		expect(left.intersect(right).isEmpty()).toBe('proven')
		expect(left.intersect(empty).isEmpty()).toBe('proven')
		expect(empty.intersect(left).isEmpty()).toBe('proven')
	})

	it('proves containment only when both required cuts are covered', () => {
		const required = Interval.from({
			order,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: true }),
		})
		const narrower = Interval.from({
			order,
			start: Bound.from({ value: 2, inclusive: true }),
			end: Bound.from({ value: 4, inclusive: true }),
		})
		expect(narrower.isSubsetOf(required)).toBe('proven')
		expect(required.isSubsetOf(narrower)).toBe('disproven')
		expect(narrower.isSubsetOf(Interval.from({ order }))).toBe('proven')
	})

	it('distinguishes inclusion, counterexamples, and unresolved one-sided ranges', () => {
		const required = Interval.from({ order, end: Bound.from({ value: 10, inclusive: false }) })
		const belowFour = Interval.from({ order, end: Bound.from({ value: 4, inclusive: false }) })
		const aboveTwelve = Interval.from({ order, start: Bound.from({ value: 12, inclusive: false }) })
		expect(Interval.point(3, order).isSubsetOf(required)).toBe('proven')
		expect(belowFour.isSubsetOf(required)).toBe('proven')
		expect(aboveTwelve.isSubsetOf(required)).toBe('unknown')
		expect(Interval.from({ order }).isSubsetOf(required)).toBe('disproven')
	})

	it('requires nonempty evidence before disproving inclusion in the empty interval', () => {
		const empty = Interval.empty(order)
		const point = Interval.point(3, order)
		const crossed = Interval.from({
			order,
			start: Bound.from({ value: 5, inclusive: true }),
			end: Bound.from({ value: 3, inclusive: true }),
		})
		expect(point.isSubsetOf(empty)).toBe('disproven')
		expect(crossed.isSubsetOf(empty)).toBe('proven')
	})

	it('does not turn failed cut coverage into a guessed non-inclusion proof', () => {
		const open = Interval.from({
			order,
			start: Bound.from({ value: 1, inclusive: false }),
			end: Bound.from({ value: 3, inclusive: false }),
		})
		const point = Interval.point(2, order)
		expect(open.isSubsetOf(point)).toBe('unknown')
		expect(point.isSubsetOf(open)).toBe('proven')
	})

	it('trusts compatible ordering semantics without asserting function identity', () => {
		const equivalent = (left: number, right: number) => order(left, right)
		const left = Interval.point(3, order)
		const right = Interval.point(3, equivalent)
		expect(left.intersect(right).contains(3)).toBe(true)
		expect(left.subtract(right)).toEqual([])
		expect(left.isSubsetOf(right)).toBe('proven')
		expect(Interval.empty(order).isSubsetOf(right)).toBe('proven')
	})

	it('interprets the same endpoint according to its start or end slot', () => {
		const endpoint = Bound.from({ value: 3, inclusive: true })
		const startsAt = Interval.from({ order, start: endpoint })
		const endsAt = Interval.from({ order, end: endpoint })
		expect(startsAt.contains(2)).toBe(false)
		expect(startsAt.contains(3)).toBe(true)
		expect(startsAt.contains(4)).toBe(true)
		expect(endsAt.contains(2)).toBe(true)
		expect(endsAt.contains(3)).toBe(true)
		expect(endsAt.contains(4)).toBe(false)
	})

	it('retains a supplied undefined endpoint value instead of treating it as an unbounded side', () => {
		const orderUndefined = (): 0 => 0
		const point = Interval.point(undefined, orderUndefined)
		expect(point.contains(undefined)).toBe(true)
		expect(point.isEmpty()).toBe('disproven')
		expect(point.isSubsetOf(Interval.empty(orderUndefined))).toBe('disproven')
	})

	it('snapshots the supplied endpoint slots without mutating the definition', () => {
		const definition = {
			order,
			start: Bound.from({ value: 1, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: true }),
		}
		const interval = Interval.from(definition)
		definition.start = Bound.from({ value: 4, inclusive: true })
		definition.end = Bound.from({ value: 4, inclusive: true })
		expect(interval.contains(2)).toBe(true)
		expect(interval.contains(4)).toBe(true)
	})

	it('rechecks endpoint relationships rather than caching a stale emptiness proof', () => {
		const start = { rank: 5 }
		const end = { rank: 3 }
		const orderRanks = (left: { rank: number }, right: { rank: number }) => order(left.rank, right.rank)
		const interval = Interval.from({
			order: orderRanks,
			start: Bound.from({ value: start, inclusive: true }),
			end: Bound.from({ value: end, inclusive: true }),
		})
		expect(interval.isEmpty()).toBe('proven')
		start.rank = 1
		expect(interval.contains({ rank: 2 })).toBe(true)
		expect(interval.isEmpty()).toBe('disproven')
	})

	it('subtracts a closed middle interval into two exclusive cut fragments', () => {
		const source = Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		})
		const removed = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: true }),
			end: Bound.from({ value: 7, inclusive: true }),
		})
		const remaining = source.subtract(removed)
		expect(remaining).toHaveLength(2)
		expect(remaining[0]?.contains(0)).toBe(true)
		expect(remaining[0]?.contains(3)).toBe(false)
		expect(remaining[1]?.contains(7)).toBe(false)
		expect(remaining[1]?.contains(10)).toBe(true)
		expect(source.contains(3)).toBe(true)
		expect(removed.contains(3)).toBe(true)
	})

	it('retains the endpoints excluded by the interval being subtracted', () => {
		const source = Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		})
		const removed = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: false }),
			end: Bound.from({ value: 7, inclusive: false }),
		})
		const remaining = source.subtract(removed)
		expect(remaining).toHaveLength(2)
		expect(remaining.some((part) => part.contains(3))).toBe(true)
		expect(remaining.some((part) => part.contains(7))).toBe(true)
		expect(remaining.some((part) => part.contains(5))).toBe(false)
	})

	it('removes the whole source when subtracting a covering or unbounded interval', () => {
		const source = Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		})
		const covering = Interval.from({
			order,
			start: Bound.from({ value: -1, inclusive: true }),
			end: Bound.from({ value: 11, inclusive: true }),
		})
		expect(source.subtract(source)).toEqual([])
		expect(source.subtract(covering)).toEqual([])
		expect(source.subtract(Interval.from({ order }))).toEqual([])
	})

	it('preserves a disjoint source as one remaining fragment', () => {
		const source = Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		})
		const removed = Interval.from({
			order,
			start: Bound.from({ value: 12, inclusive: true }),
			end: Bound.from({ value: 13, inclusive: true }),
		})
		const remaining = source.subtract(removed)
		expect(remaining).toHaveLength(1)
		expect(remaining[0]?.contains(0)).toBe(true)
		expect(remaining[0]?.contains(10)).toBe(true)
	})

	it('subtracts one-sided restrictions with the complementary edge inclusivity', () => {
		const source = Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 10, inclusive: true }),
		})
		const afterFour = source.subtract(Interval.from({ order, end: Bound.from({ value: 4, inclusive: false }) }))
		const beforeSeven = source.subtract(Interval.from({ order, start: Bound.from({ value: 7, inclusive: true }) }))
		expect(afterFour).toHaveLength(1)
		expect(afterFour[0]?.contains(4)).toBe(true)
		expect(afterFour[0]?.contains(3)).toBe(false)
		expect(beforeSeven).toHaveLength(1)
		expect(beforeSeven[0]?.contains(7)).toBe(false)
		expect(beforeSeven[0]?.contains(6)).toBe(true)
	})

	it('supplies empty and point variant subtraction behavior', () => {
		const point = Interval.point(3, order)
		const empty = Interval.empty(order)
		expect(empty.subtract(point)).toEqual([])
		expect(point.subtract(point)).toEqual([])
		const unchanged = point.subtract(empty)
		expect(unchanged).toHaveLength(1)
		expect(unchanged[0]).not.toBe(point)
		expect(unchanged[0]?.contains(3)).toBe(true)
	})

	it('keeps unresolved open-gap fragments rather than discarding them as empty', () => {
		const gap = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: false }),
			end: Bound.from({ value: 4, inclusive: false }),
		})
		const remaining = gap.subtract(Interval.point(3, order))
		expect(remaining).toHaveLength(1)
		expect(remaining[0]?.isEmpty()).toBe('unknown')
		expect(remaining[0]?.contains(3.5)).toBe(true)
	})

	it('handles touching cut positions according to the removed endpoint inclusivity', () => {
		const source = Interval.from({
			order,
			start: Bound.from({ value: 0, inclusive: true }),
			end: Bound.from({ value: 3, inclusive: true }),
		})
		const included = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: true }),
			end: Bound.from({ value: 5, inclusive: true }),
		})
		const excluded = Interval.from({
			order,
			start: Bound.from({ value: 3, inclusive: false }),
			end: Bound.from({ value: 5, inclusive: true }),
		})
		expect(source.subtract(included).some((part) => part.contains(3))).toBe(false)
		expect(source.subtract(excluded).some((part) => part.contains(3))).toBe(true)
	})

	it('propagates failures and rejects impossible results in cross-bound ordering', () => {
		const failure = new Error('Ordering failed')
		const failing = (): never => {
			throw failure
		}
		const start = Bound.from({ value: 3, inclusive: true })
		const end = Bound.from({ value: 3, inclusive: true })
		expect(() => Interval.from({ order: failing, start, end }).isEmpty()).toThrow(failure)
		const forged = (() => 2) as unknown as (left: number, right: number) => -1 | 0 | 1
		expect(() => Interval.from({ order: forged, start, end }).isEmpty()).toThrow(/Invalid ordering result/)
		expect(() => Interval.from({ order: forged, start }).contains(4)).toThrow(/Invalid ordering result/)
		expect(() => Interval.from({ order: forged, end }).contains(4)).toThrow(/Invalid ordering result/)
		expect(() => Interval.from({ order: failing, start }).contains(4)).toThrow(failure)
	})
}
