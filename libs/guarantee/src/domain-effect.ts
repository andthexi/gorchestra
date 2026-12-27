import { Domain } from './domain.js'

export type DomainKnowledge<Value> = Readonly<{ known: true; domain: Domain<Value> }> | Readonly<{ known: false }>

export class DomainEffect<Input, Output> {
	readonly #definition

	private constructor(definition: {
		forward: (input: DomainKnowledge<Input>) => DomainKnowledge<Output>
		backward: (requirement: DomainKnowledge<Output>) => DomainKnowledge<Input>
	}) {
		this.#definition = { ...definition }
	}

	static from<Input, Output>(definition: {
		forward: (input: DomainKnowledge<Input>) => DomainKnowledge<Output>
		backward: (requirement: DomainKnowledge<Output>) => DomainKnowledge<Input>
	}): DomainEffect<Input, Output> {
		return new DomainEffect(definition)
	}

	static identity<Value>(): DomainEffect<Value, Value> {
		return new DomainEffect({ forward: (input) => input, backward: (requirement) => requirement })
	}

	static filter<Value>(domain: Domain<Value>): DomainEffect<Value, Value> {
		return new DomainEffect({
			forward: (input) => {
				switch (input.known) {
					case true:
						return { known: true, domain: input.domain.intersect(domain) }
					case false:
						return { known: true, domain }
					default:
						throw new Error('Invalid domain knowledge')
				}
			},
			backward: (requirement) => {
				switch (requirement.known) {
					case true:
						return { known: true, domain: requirement.domain.intersect(domain) }
					case false:
						return { known: false }
					default:
						throw new Error('Invalid domain knowledge')
				}
			},
		})
	}

	static none<Input = unknown, Output = Input>(): DomainEffect<Input, Output> {
		return new DomainEffect({ forward: () => ({ known: false }), backward: () => ({ known: false }) })
	}

	forward(input: DomainKnowledge<Input>): DomainKnowledge<Output> {
		return this.#definition.forward(input)
	}

	backward(requirement: DomainKnowledge<Output>): DomainKnowledge<Input> {
		return this.#definition.backward(requirement)
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { Bound } = await import('./bound.js')
	const { Interval } = await import('./interval.js')
	const orderNumbers = (left: number, right: number): -1 | 0 | 1 => {
		if (left < right) return -1
		if (left > right) return 1
		if (left === right) return 0
		throw new Error('Numbers are unordered')
	}
	const orderStrings = (left: string, right: string): -1 | 0 | 1 => (left < right ? -1 : left > right ? 1 : 0)
	const numbers = (start: number, end: number, endInclusive = true) =>
		Domain.from({
			order: orderNumbers,
			intervals: [
				Interval.from({
					order: orderNumbers,
					start: Bound.from({ value: start, inclusive: true }),
					end: Bound.from({ value: end, inclusive: endInclusive }),
				}),
			],
		})
	const known = <Value>(domain: Domain<Value>): DomainKnowledge<Value> => ({ known: true, domain })
	const domainOf = <Value>(knowledge: DomainKnowledge<Value>): Domain<Value> => {
		switch (knowledge.known) {
			case true:
				return knowledge.domain
			case false:
				throw new Error('Expected known domain knowledge')
			default:
				throw new Error('Invalid domain knowledge')
		}
	}

	it('retains complete authored behaviors without executing them during construction', () => {
		let forwards = 0,
			backwards = 0
		const input = known(numbers(1, 1))
		const output = known(Domain.from({ order: orderStrings, intervals: [Interval.point('a', orderStrings)] }))
		const effect = DomainEffect.from<number, string>({
			forward: (received) => {
				forwards += 1
				expect(received).toBe(input)
				return output
			},
			backward: (received) => {
				backwards += 1
				expect(received).toBe(output)
				return received.known && received.domain.contains('a') ? input : { known: false }
			},
		})
		expectTypeOf<typeof effect>().toEqualTypeOf<DomainEffect<number, string>>()
		expectTypeOf<typeof effect.forward>().parameters.toEqualTypeOf<[input: DomainKnowledge<number>]>()
		expectTypeOf<typeof effect.backward>().parameters.toEqualTypeOf<[requirement: DomainKnowledge<string>]>()
		expect(forwards).toBe(0)
		expect(backwards).toBe(0)
		expect(effect.forward(input)).toBe(output)
		expect(effect.backward(output)).toBe(input)
		expect(forwards).toBe(1)
		expect(backwards).toBe(1)
	})

	it('snapshots behavior functions instead of retaining a mutable definition record', () => {
		const input = known(numbers(1, 3))
		const definition = {
			forward: (knowledge: DomainKnowledge<number>) => knowledge,
			backward: (knowledge: DomainKnowledge<number>) => knowledge,
		}
		const effect = DomainEffect.from(definition)
		definition.forward = () => ({ known: false })
		definition.backward = () => ({ known: false })
		expect(effect.forward(input)).toBe(input)
		expect(effect.backward(input)).toBe(input)
	})

	it('preserves known and unknown knowledge through identity in both directions', () => {
		const effect = DomainEffect.identity<number>()
		const input = known(numbers(1, 3))
		const unknown: DomainKnowledge<number> = { known: false }
		expect(effect.forward(input)).toBe(input)
		expect(effect.backward(input)).toBe(input)
		expect(effect.forward(unknown)).toBe(unknown)
		expect(effect.backward(unknown)).toBe(unknown)
	})

	it('narrows a known forward output cover through an exact filter', () => {
		const accepted = numbers(0, 4, false)
		const effect = DomainEffect.filter(accepted)
		const input = known(numbers(1, 10))
		const outputs = domainOf(effect.forward(input))
		expectTypeOf<typeof effect>().toEqualTypeOf<DomainEffect<number, number>>()
		expect(outputs.contains(1)).toBe(true)
		expect(outputs.contains(3)).toBe(true)
		expect(outputs.contains(4)).toBe(false)
		expect(outputs.contains(0)).toBe(false)
		expect(input.known && input.domain.contains(10)).toBe(true)
	})

	it('establishes a forward filter bound even when incoming knowledge is unknown', () => {
		const accepted = numbers(0, 4, false)
		const outputs = DomainEffect.filter(accepted).forward({ known: false })
		expect(domainOf(outputs)).toBe(accepted)
		expect(domainOf(outputs).contains(3)).toBe(true)
		expect(domainOf(outputs).contains(4)).toBe(false)
	})

	it('guarantees only filter inputs within a known downstream requirement', () => {
		const effect = DomainEffect.filter(numbers(0, 4, false))
		const inputs = domainOf(effect.backward(known(numbers(2, 10))))
		expect(inputs.contains(2)).toBe(true)
		expect(inputs.contains(3)).toBe(true)
		expect(inputs.contains(1)).toBe(false)
		expect(inputs.contains(4)).toBe(false)
	})

	it('does not replace an unknown backward requirement with the filter acceptance domain', () => {
		const effect = DomainEffect.filter(numbers(0, 4, false))
		expect(effect.backward({ known: false })).toEqual({ known: false })
	})

	it('keeps known empty domains distinct from unknown knowledge', () => {
		const effect = DomainEffect.filter(numbers(0, 4, false))
		const empty = known(Domain.empty(orderNumbers))
		expect(domainOf(effect.forward(empty)).isEmpty()).toBe('proven')
		expect(domainOf(effect.backward(empty)).isEmpty()).toBe('proven')
		expect(effect.backward({ known: false })).toEqual({ known: false })
	})

	it('provides no knowledge in either direction without inspecting supplied domains', () => {
		const unused = (): never => {
			throw new Error('Domain analysis must not run')
		}
		const unexamined = known(
			Domain.from({
				order: unused,
				intervals: [
					Interval.from({
						order: unused,
						start: Bound.from({ value: 1, inclusive: true }),
						end: Bound.from({ value: 3, inclusive: true }),
					}),
				],
			}),
		)
		const effect = DomainEffect.none<number, string>()
		const requirement = known(Domain.from({ order: orderStrings, intervals: [Interval.point('a', orderStrings)] }))
		expect(effect.forward(unexamined)).toEqual({ known: false })
		expect(effect.backward(requirement)).toEqual({ known: false })
		expect(DomainEffect.none<number>().forward({ known: false })).toEqual({ known: false })
	})

	it('lets authored variants return unknown independently for either direction', () => {
		const input = known(numbers(1, 3))
		const output = known(numbers(2, 4))
		const effect = DomainEffect.from<number, number>({ forward: () => output, backward: () => ({ known: false }) })
		expect(effect.forward(input)).toBe(output)
		expect(effect.backward(output)).toEqual({ known: false })
	})

	it('propagates authored behavior failures without retrying or inventing knowledge', () => {
		const failure = new Error('Knowledge computation failed')
		let forwards = 0,
			backwards = 0
		const effect = DomainEffect.from<number, number>({
			forward: () => {
				forwards += 1
				throw failure
			},
			backward: () => {
				backwards += 1
				throw failure
			},
		})
		expect(() => effect.forward({ known: false })).toThrow(failure)
		expect(() => effect.backward({ known: false })).toThrow(failure)
		expect(forwards).toBe(1)
		expect(backwards).toBe(1)
	})

	it('rejects impossible knowledge markers in the filter variant', () => {
		const effect = DomainEffect.filter(numbers(0, 4, false))
		const forged = { known: 'unsupported' } as unknown as DomainKnowledge<number>
		expect(() => effect.forward(forged)).toThrow(/Invalid domain knowledge/)
		expect(() => effect.backward(forged)).toThrow(/Invalid domain knowledge/)
	})
}
