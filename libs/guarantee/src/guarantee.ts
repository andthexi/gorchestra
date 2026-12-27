import { DomainEffect } from './domain-effect.js'
import type { DomainKnowledge } from './domain-effect.js'
import { Domain } from './domain.js'
import { Interval } from './interval.js'
import type { OrderFn } from './order.js'

export class Guarantee<Input, Output> {
	readonly #definition

	private constructor(definition: {
		inputOrder: OrderFn<Input>
		outputOrder: OrderFn<Output>
		forward: (input: DomainKnowledge<Input>) => DomainKnowledge<Output>
		backward: (requirement: DomainKnowledge<Output>) => DomainKnowledge<Input>
	}) {
		this.#definition = { ...definition }
	}

	static from<Value>(definition: { order: OrderFn<Value> }): Guarantee<Value, Value> {
		const { order } = definition
		return new Guarantee({
			inputOrder: order,
			outputOrder: order,
			forward: (input) => input,
			backward: (requirement) => requirement,
		})
	}

	chain<Next>(definition: {
		order: OrderFn<Next>
		compile: (orders: Readonly<{ input: OrderFn<Output>; output: OrderFn<Next> }>) => DomainEffect<Output, Next>
	}): Guarantee<Input, Next> {
		const { order, compile } = definition
		const effect = compile({ input: this.#definition.outputOrder, output: order })
		return new Guarantee({
			inputOrder: this.#definition.inputOrder,
			outputOrder: order,
			forward: (input) => effect.forward(this.forward(input)),
			backward: (requirement) => this.backward(effect.backward(requirement)),
		})
	}

	forward(input: DomainKnowledge<Input> = { known: false }): DomainKnowledge<Output> {
		Guarantee.#assertKnowledge(input, this.#definition.inputOrder)
		const output = this.#definition.forward(input)
		Guarantee.#assertKnowledge(output, this.#definition.outputOrder)
		return output
	}

	backward(requirement: DomainKnowledge<Output>): DomainKnowledge<Input> {
		Guarantee.#assertKnowledge(requirement, this.#definition.outputOrder)
		const input = this.#definition.backward(requirement)
		Guarantee.#assertKnowledge(input, this.#definition.inputOrder)
		return input
	}

	guarantees<ProvidedInput>(provided: Guarantee<ProvidedInput, Input>): boolean {
		if (provided.#definition.outputOrder !== this.#definition.inputOrder)
			throw new Error('Provided output and required input ordering contexts do not match')
		const outputs = provided.forward()
		switch (outputs.known) {
			case false:
				return false
			case true:
				break
			default:
				throw new Error('Invalid domain knowledge')
		}
		switch (outputs.domain.isEmpty()) {
			case 'proven':
				return true
			case 'disproven':
			case 'unknown':
				break
			default:
				throw new Error('Invalid emptiness result')
		}
		const order = this.#definition.outputOrder
		const accepted = this.backward({
			known: true,
			domain: Domain.from({ order, intervals: [Interval.from({ order })] }),
		})
		switch (accepted.known) {
			case false:
				return false
			case true:
				break
			default:
				throw new Error('Invalid domain knowledge')
		}
		switch (outputs.domain.isSubsetOf(accepted.domain)) {
			case 'proven':
				return true
			case 'disproven':
			case 'unknown':
				return false
			default:
				throw new Error('Invalid inclusion result')
		}
	}

	static #assertKnowledge<Value>(knowledge: DomainKnowledge<Value>, order: OrderFn<Value>): void {
		switch (knowledge.known) {
			case false:
				return
			case true:
				if (knowledge.domain.order !== order)
					throw new Error('Domain knowledge uses a different ordering context')
				return
			default:
				throw new Error('Invalid domain knowledge')
		}
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { Bound } = await import('./bound.js')
	const order: OrderFn<number> = (left, right) => (left < right ? -1 : left > right ? 1 : 0)
	const strings: OrderFn<string> = (left, right) => (left < right ? -1 : left > right ? 1 : 0)
	const known = <Value>(domain: Domain<Value>): DomainKnowledge<Value> => ({ known: true, domain })
	const domainOf = <Value>(knowledge: DomainKnowledge<Value>): Domain<Value> => {
		switch (knowledge.known) {
			case true:
				return knowledge.domain
			case false:
				throw new Error('Expected known knowledge')
			default:
				throw new Error('Invalid domain knowledge')
		}
	}
	const point = (value: number) => Domain.from({ order, intervals: [Interval.point(value, order)] })
	const below = (value: number) =>
		Domain.from({ order, intervals: [Interval.from({ order, end: Bound.from({ value, inclusive: false }) })] })
	const above = (value: number) =>
		Domain.from({ order, intervals: [Interval.from({ order, start: Bound.from({ value, inclusive: false }) })] })
	const filter = (domain: Domain<number>) =>
		Guarantee.from({ order }).chain({ order, compile: () => DomainEffect.filter(domain) })

	it('establishes an identity pipeline with authoritative known and unknown results', () => {
		const identity = Guarantee.from({ order })
		const input = known(point(3))
		expectTypeOf<typeof identity>().toEqualTypeOf<Guarantee<number, number>>()
		expectTypeOf<typeof identity.guarantees>().returns.toEqualTypeOf<boolean>()
		expect(identity.forward()).toEqual({ known: false })
		expect(identity.forward(input)).toBe(input)
		expect(identity.backward(input)).toBe(input)
	})

	it('compiles each appended effect once with resolved ordering context, without executing it', () => {
		let compilations = 0,
			forwards = 0,
			backwards = 0
		const pipeline = Guarantee.from({ order }).chain({
			order,
			compile: (orders) => {
				compilations += 1
				expect(orders.input).toBe(order)
				expect(orders.output).toBe(order)
				return DomainEffect.from<number, number>({
					forward: (input) => {
						forwards += 1
						return input
					},
					backward: (requirement) => {
						backwards += 1
						return requirement
					},
				})
			},
		})
		expect(compilations).toBe(1)
		expect(forwards).toBe(0)
		expect(backwards).toBe(0)
		pipeline.forward(known(point(3)))
		pipeline.backward(known(point(3)))
		expect(compilations).toBe(1)
		expect(forwards).toBe(1)
		expect(backwards).toBe(1)
	})

	it('composes forward in execution order and backward in reverse order', () => {
		const trace: string[] = []
		const pipeline = Guarantee.from({ order })
			.chain({
				order,
				compile: () =>
					DomainEffect.from<number, number>({
						forward: () => {
							trace.push('forward:first')
							return known(point(2))
						},
						backward: (requirement) => {
							trace.push('backward:first')
							expect(domainOf(requirement).contains(2)).toBe(true)
							return known(point(1))
						},
					}),
			})
			.chain({
				order,
				compile: () =>
					DomainEffect.from<number, number>({
						forward: (input) => {
							trace.push('forward:second')
							expect(domainOf(input).contains(2)).toBe(true)
							return known(point(3))
						},
						backward: () => {
							trace.push('backward:second')
							return known(point(2))
						},
					}),
			})
		expect(domainOf(pipeline.forward()).contains(3)).toBe(true)
		expect(domainOf(pipeline.backward(known(point(3)))).contains(1)).toBe(true)
		expect(trace).toEqual(['forward:first', 'forward:second', 'backward:second', 'backward:first'])
	})

	it('keeps earlier branches unchanged when appending and branching', () => {
		const base = Guarantee.from({ order })
		const initial = base.chain({ order, compile: () => DomainEffect.filter(below(10)) })
		const narrower = initial.chain({ order, compile: () => DomainEffect.filter(below(4)) })
		const sibling = initial.chain({ order, compile: () => DomainEffect.filter(above(12)) })
		expect(base.forward()).toEqual({ known: false })
		expect(domainOf(initial.forward()).contains(7)).toBe(true)
		expect(domainOf(narrower.forward()).contains(7)).toBe(false)
		expect(domainOf(sibling.forward()).isEmpty()).toBe('proven')
		expect(domainOf(initial.forward()).contains(7)).toBe(true)
	})

	it('checks singleton, narrower-range, incompatible-range, and unbounded providers', () => {
		const required = filter(below(10))
		const all = Domain.from({ order, intervals: [Interval.from({ order })] })
		expect(required.guarantees(filter(point(3)))).toBe(true)
		expect(required.guarantees(filter(below(4)))).toBe(true)
		expect(required.guarantees(filter(above(12)))).toBe(false)
		expect(required.guarantees(filter(all))).toBe(false)
	})

	it('seeds the required backward chain from a known unrestricted terminal domain', () => {
		let requiredForwards = 0,
			providedBackwards = 0
		const required = Guarantee.from({ order }).chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: () => {
						requiredForwards += 1
						return { known: false }
					},
					backward: (requirement) => {
						expect(domainOf(requirement).contains(-100)).toBe(true)
						expect(domainOf(requirement).contains(100)).toBe(true)
						return known(below(10))
					},
				}),
		})
		const provided = Guarantee.from({ order }).chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: () => known(point(3)),
					backward: () => {
						providedBackwards += 1
						return { known: false }
					},
				}),
		})
		expect(required.guarantees(provided)).toBe(true)
		expect(requiredForwards).toBe(0)
		expect(providedBackwards).toBe(0)
	})

	it('supports typed cross-carrier effect chains and compares their final output context', () => {
		const value = Domain.from({ order: strings, intervals: [Interval.point('a', strings)] })
		const pipeline = Guarantee.from({ order }).chain({
			order: strings,
			compile: (orders) => {
				expect(orders.input).toBe(order)
				expect(orders.output).toBe(strings)
				return DomainEffect.from<number, string>({
					forward: () => known(value),
					backward: (requirement) =>
						requirement.known && requirement.domain.contains('a') ? known(point(1)) : { known: false },
				})
			},
		})
		expectTypeOf<typeof pipeline>().toEqualTypeOf<Guarantee<number, string>>()
		expect(domainOf(pipeline.forward()).contains('a')).toBe(true)
		expect(Guarantee.from({ order: strings }).guarantees(pipeline)).toBe(true)
	})

	it('does not interpret failed safe-summary inclusion as an actual incompatibility proof', () => {
		const cover = Domain.from({
			order,
			intervals: [
				Interval.from({
					order,
					start: Bound.from({ value: 0, inclusive: true }),
					end: Bound.from({ value: 10, inclusive: true }),
				}),
			],
		})
		const provided = Guarantee.from({ order }).chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({ forward: () => known(cover), backward: () => ({ known: false }) }),
		})
		expect(filter(below(4)).guarantees(provided)).toBe(false)
	})

	it('returns false for unknown provided outputs or unknown required input guarantees', () => {
		const unknown = Guarantee.from({ order }).chain({ order, compile: () => DomainEffect.none<number>() })
		expect(filter(below(10)).guarantees(unknown)).toBe(false)
		expect(unknown.guarantees(filter(point(3)))).toBe(false)
	})

	it('proves a known-empty provider without evaluating unknown required acceptance', () => {
		let backwards = 0
		const required = Guarantee.from({ order }).chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: () => ({ known: false }),
					backward: () => {
						backwards += 1
						throw new Error('Must not run')
					},
				}),
		})
		expect(required.guarantees(filter(Domain.empty(order)))).toBe(true)
		expect(backwards).toBe(0)
	})

	it('rejects mismatched provider-output and required-input contexts before invoking effects', () => {
		let calls = 0
		const other: OrderFn<number> = (left, right) => order(left, right)
		const provided = Guarantee.from({ order: other }).chain({
			order: other,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: () => {
						calls += 1
						return { known: false }
					},
					backward: () => ({ known: false }),
				}),
		})
		expect(() => Guarantee.from({ order }).guarantees(provided)).toThrow(/ordering contexts do not match/)
		expect(calls).toBe(0)
	})

	it('validates known seeds before calling compiled forward or backward behaviors', () => {
		let calls = 0
		const other: OrderFn<number> = (left, right) => order(left, right)
		const foreign = known(Domain.from({ order: other, intervals: [Interval.point(3, other)] }))
		const pipeline = Guarantee.from({ order }).chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: (input) => {
						calls += 1
						return input
					},
					backward: (requirement) => {
						calls += 1
						return requirement
					},
				}),
		})
		expect(() => pipeline.forward(foreign)).toThrow(/different ordering context/)
		expect(() => pipeline.backward(foreign)).toThrow(/different ordering context/)
		expect(calls).toBe(0)
	})

	it('rejects invalid intermediate forward context before the next effect runs', () => {
		let nextCalls = 0
		const other: OrderFn<number> = (left, right) => order(left, right)
		const foreign = known(Domain.from({ order: other, intervals: [Interval.point(3, other)] }))
		const first = Guarantee.from({ order }).chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({ forward: () => foreign, backward: () => ({ known: false }) }),
		})
		const pipeline = first.chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: (input) => {
						nextCalls += 1
						return input
					},
					backward: (requirement) => requirement,
				}),
		})
		expect(() => pipeline.forward()).toThrow(/different ordering context/)
		expect(nextCalls).toBe(0)
	})

	it('rejects invalid intermediate backward context before preceding effects run', () => {
		let earlierCalls = 0
		const other: OrderFn<number> = (left, right) => order(left, right)
		const foreign = known(Domain.from({ order: other, intervals: [Interval.point(3, other)] }))
		const first = Guarantee.from({ order }).chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: (input) => input,
					backward: (requirement) => {
						earlierCalls += 1
						return requirement
					},
				}),
		})
		const pipeline = first.chain({
			order,
			compile: () => DomainEffect.from<number, number>({ forward: (input) => input, backward: () => foreign }),
		})
		expect(() => pipeline.backward(known(point(3)))).toThrow(/different ordering context/)
		expect(earlierCalls).toBe(0)
	})

	it('propagates compilation and effect failures without retrying or mutating earlier branches', () => {
		const failure = new Error('Effect failed')
		const base = Guarantee.from({ order })
		let compilations = 0,
			forwards = 0
		expect(() =>
			base.chain({
				order,
				compile: () => {
					compilations += 1
					throw failure
				},
			}),
		).toThrow(failure)
		const failing = base.chain({
			order,
			compile: () =>
				DomainEffect.from<number, number>({
					forward: () => {
						forwards += 1
						throw failure
					},
					backward: () => ({ known: false }),
				}),
		})
		expect(() => failing.forward()).toThrow(failure)
		expect(compilations).toBe(1)
		expect(forwards).toBe(1)
		expect(base.forward()).toEqual({ known: false })
	})

	it('rejects impossible knowledge markers at orchestration boundaries', () => {
		const forged = { known: 'invalid' } as unknown as DomainKnowledge<number>
		const identity = Guarantee.from({ order })
		expect(() => identity.forward(forged)).toThrow(/Invalid domain knowledge/)
		expect(() => identity.backward(forged)).toThrow(/Invalid domain knowledge/)
	})
}
