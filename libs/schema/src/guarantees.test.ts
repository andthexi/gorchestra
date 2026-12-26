import { expect, expectTypeOf, it } from 'vitest'

import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import type { Acceptance, ProofCompiler, ProofFn } from './guarantees.js'

type NumberOutputs = Readonly<{ minimum: number; maximum: number }>

it('binds required arguments once and reuses the bound proof with different provided information', () => {
	let compilations = 0
	let resolutions = 0
	const minimum = Guarantee.compare((required: number) => {
		compilations += 1
		return (provided: NumberOutputs | undefined) => {
			resolutions += 1
			return provided !== undefined && provided.minimum >= required
		}
	})
	const required = minimum.compile(10)
	const outputs42: NumberOutputs = { minimum: 42, maximum: 42 }
	const outputs5: NumberOutputs = { minimum: 5, maximum: 5 }

	expectTypeOf<typeof minimum>().toEqualTypeOf<
		Guarantee<(required: number) => (provided: NumberOutputs | undefined) => boolean>
	>()
	expectTypeOf<typeof minimum.compile>().parameters.toEqualTypeOf<[required: number]>()
	expectTypeOf<typeof required>().toEqualTypeOf<(provided: NumberOutputs | undefined) => boolean>()
	expect(compilations).toBe(1)
	expect(resolutions).toBe(0)
	expect(required(outputs42)).toBe(true)
	expect(required(outputs5)).toBe(false)
	expect(required(undefined)).toBe(false)
	expect(required(outputs42)).toBe(true)
	expect(compilations).toBe(1)
	expect(resolutions).toBe(4)
	expect(minimum.compile(100)(outputs42)).toBe(false)
	expect(compilations).toBe(2)
})

it('lets proof implementations choose their provided-information type and resolution behavior', () => {
	const contains = Guarantee.compare(
		(required: string) => (provided: Readonly<{ value: string }>) => provided.value.includes(required),
	)
	const provided = { value: 'hello' }

	expectTypeOf<typeof contains>().toEqualTypeOf<
		Guarantee<(required: string) => (provided: Readonly<{ value: string }>) => boolean>
	>()
	expect(contains.compile('ell')(provided)).toBe(true)
	expect(contains.compile('world')(provided)).toBe(false)
})

it.each([undefined, null, false, 0, ''])(
	'forwards primitive provided values including %j without normalization',
	(value) => {
		let received: unknown
		const guarantee = Guarantee.compare(() => (provided: typeof value) => {
			received = provided
			return Object.is(provided, value)
		})
		const proof = guarantee.compile()

		expectTypeOf<typeof proof>().toEqualTypeOf<(provided: typeof value) => boolean>()
		expect(proof(value)).toBe(true)
		expect(received).toBe(value)
	},
)

it('passes the original provided object directly to the bound proof', () => {
	const provided = Object.freeze({ minimum: 42, maximum: 42 })
	let received: NumberOutputs | undefined
	const guarantee = Guarantee.compare(() => (value: NumberOutputs) => {
		received = value
		return value.minimum >= 10
	})

	expect(guarantee.compile()(provided)).toBe(true)
	expect(received).toBe(provided)
})

it('preserves optional argument tuples and omitted versus explicitly supplied undefined positions', () => {
	const lengths: number[] = []
	const literal = Guarantee.compare((...args: [required: string, suffix?: string]) => {
		lengths.push(args.length)
		return (provided: string) => provided === args[0] + (args[1] ?? '')
	})

	expectTypeOf<typeof literal.compile>().parameters.toEqualTypeOf<[required: string, suffix?: string]>()
	expect(literal.compile('hello')('hello')).toBe(true)
	expect(literal.compile('hello', undefined)('hello')).toBe(true)
	expect(literal.compile('hel', 'lo')('hello')).toBe(true)
	expect(lengths).toEqual([1, 2, 2])
})

it('retains array-based proof subjects without converting them into acceptance callbacks', () => {
	const guarantee: Guarantee<ProofCompiler<[minimum: number], readonly number[]>> = Guarantee.compare(
		(minimum) => (provided) => {
			for (const value of provided) {
				if (!(value >= minimum)) return false
			}
			return true
		},
	)
	const proof = guarantee.compile(10)
	expectTypeOf<typeof proof>().toEqualTypeOf<ProofFn<readonly number[]>>()
	expect(proof([42, 50], new ExecutionContext(false))).toBe(true)
	expect(proof([2, 42], new ExecutionContext(false))).toBe(false)
	expect(proof([], new ExecutionContext(false))).toBe(true)
})

it('supports zero-argument proofs without inventing a provided parameter', () => {
	const universal = Guarantee.compare(() => () => true)
	const proof = universal.compile()

	expectTypeOf<typeof universal.compile>().parameters.toEqualTypeOf<[]>()
	expectTypeOf<typeof proof>().parameters.toEqualTypeOf<[]>()
	expect(proof()).toBe(true)
})

it('propagates compiler exceptions unchanged without implicit retries', () => {
	const failure = new Error('Cannot compile proof')
	let calls = 0
	const guarantee = Guarantee.compare(() => {
		calls += 1
		throw failure
	})

	expect(calls).toBe(0)
	expect(() => guarantee.compile()).toThrow(failure)
	expect(calls).toBe(1)
})

it('propagates bound proof exceptions unchanged without implicit retries', () => {
	const failure = new Error('Cannot resolve proof')
	let calls = 0
	let received: number | undefined
	const guarantee = Guarantee.compare(() => (provided: number) => {
		calls += 1
		received = provided
		throw failure
	})
	const proof = guarantee.compile()

	expect(calls).toBe(0)
	expect(() => proof(42)).toThrow(failure)
	expect(calls).toBe(1)
	expect(received).toBe(42)
})

it('retains the authored comparison compiler and its complete generic signature', () => {
	const compile =
		<Value>(required: Value) =>
		(provided: Value) =>
			Object.is(required, provided)
	const guarantee = Guarantee.compare(compile)
	const value = { name: 'hello' }
	const proof = guarantee.compile(value)

	expectTypeOf<typeof guarantee.compile>().toEqualTypeOf<typeof compile>()
	expectTypeOf<typeof proof>().parameters.toEqualTypeOf<[provided: { name: string }]>()
	expect(guarantee.compile).toBe(compile)
	expect(proof(value)).toBe(true)
	expect(proof({ name: 'hello' })).toBe(false)
})

it('preserves comparison callbacks with additional owner-supplied parameters', () => {
	const compile = (required: number) => (provided: number, offset: number) => provided + offset >= required
	const guarantee = Guarantee.compare(compile)
	const proof = guarantee.compile(10)

	expectTypeOf<typeof guarantee.compile>().toEqualTypeOf<typeof compile>()
	expectTypeOf<typeof proof>().parameters.toEqualTypeOf<[provided: number, offset: number]>()
	expect(proof(5, 5)).toBe(true)
	expect(proof(5, 4)).toBe(false)
})

it('infers comparison argument types from the owning contract without repeated factory generics', () => {
	const guarantee: Guarantee<ProofCompiler<[required: number], number>> = Guarantee.compare(
		(required) => (provided) => provided >= required,
	)

	expectTypeOf<typeof guarantee.compile>().parameters.toEqualTypeOf<[required: number]>()
	expect(guarantee.compile(10)(42, new ExecutionContext(false))).toBe(true)
	expect(guarantee.compile(10)(5, new ExecutionContext(false))).toBe(false)
})

it('binds an exhaustive provided domain into a reusable acceptance proof', () => {
	const calls: number[] = []
	const guarantee = Guarantee.finite((literal: number) => {
		calls.push(literal)
		return [literal]
	})
	const proof = guarantee.compile(42)
	const checked: number[] = []

	expectTypeOf<typeof guarantee>().toEqualTypeOf<Guarantee<ProofCompiler<[literal: number], Acceptance<number>>>>()
	expectTypeOf<typeof proof>().toEqualTypeOf<ProofFn<Acceptance<number>>>()
	expect(calls).toEqual([42])
	expect(checked).toEqual([])
	expect(
		proof((value) => {
			checked.push(value)
			return value >= 10
		}, new ExecutionContext(false)),
	).toBe(true)
	expect(proof((value) => value >= 100, new ExecutionContext(false))).toBe(false)
	expect(checked).toEqual([42])
	expect(calls).toEqual([42])
	expect(guarantee.compile(5)((value) => value >= 10, new ExecutionContext(false))).toBe(false)
	expect(calls).toEqual([42, 5])
})

it('passes every finite value by identity in order without cloning or deduplication', () => {
	const first = Object.freeze({ name: 'first' })
	const second = Object.freeze({ name: 'second' })
	const outputs = Object.freeze([first, second, first])
	let received: typeof first | undefined
	const visited: (typeof first | typeof second)[] = []
	const guarantee = Guarantee.finite((literal: typeof first) => {
		received = literal
		return outputs
	})
	const proof = guarantee.compile(first)

	expect(received).toBe(first)
	expect(
		proof((value) => {
			visited.push(value)
			return true
		}, new ExecutionContext(false)),
	).toBe(true)
	expect(visited).toHaveLength(3)
	expect(visited[0]).toBe(first)
	expect(visited[1]).toBe(second)
	expect(visited[2]).toBe(first)
	expect(outputs).toEqual([first, second, first])
})

it('forwards primitive finite values without normalization', () => {
	const outputs = Object.freeze([undefined, null, false, 0, '', 42])
	const visited: unknown[] = []
	const guarantee = Guarantee.finite(() => outputs)

	expectTypeOf<typeof guarantee.compile>().parameters.toEqualTypeOf<[]>()
	expect(
		guarantee.compile()((value) => {
			visited.push(value)
			return true
		}, new ExecutionContext(false)),
	).toBe(true)
	expect(visited).toEqual([undefined, null, false, 0, '', 42])
})

it('proves an explicitly empty domain without invoking the acceptance callback', () => {
	let compilations = 0,
		checks = 0
	const guarantee = Guarantee.finite(() => {
		compilations += 1
		return Object.freeze([])
	})
	const proof = guarantee.compile()

	expect(compilations).toBe(1)
	expect(
		proof(() => {
			checks += 1
			return false
		}, new ExecutionContext(false)),
	).toBe(true)
	expect(checks).toBe(0)
	expect(compilations).toBe(1)
})

it('visits sparse finite domain positions as undefined without rewriting them', () => {
	const sparse = new Array<unknown>(2)
	sparse[1] = 42
	const visited: unknown[] = []
	const guarantee = Guarantee.finite(() => sparse)
	const proof = guarantee.compile()

	expect(
		proof((value) => {
			visited.push(value)
			return true
		}, new ExecutionContext(false)),
	).toBe(true)
	expect(visited).toEqual([undefined, 42])
	expect(0 in sparse).toBe(false)
})

it('stops a finite proof at the first rejected value', () => {
	const visited: number[] = []
	const guarantee = Guarantee.finite(() => [10, 2, 42])

	expect(
		guarantee.compile()((value) => {
			visited.push(value)
			return value >= 10
		}, new ExecutionContext(false)),
	).toBe(false)
	expect(visited).toEqual([10, 2])
})

it('forwards optional provided construction arguments without padding omitted positions', () => {
	const calls: [literal: string, suffix?: string][] = []
	const guarantee = Guarantee.finite((...args: [literal: string, suffix?: string]) => {
		calls.push(args)
		return [args[0] + (args[1] ?? '')]
	})

	expectTypeOf<typeof guarantee.compile>().parameters.toEqualTypeOf<[literal: string, suffix?: string]>()
	expect(guarantee.compile('hello')((value) => value === 'hello', new ExecutionContext(false))).toBe(true)
	expect(guarantee.compile('hello', undefined)((value) => value === 'hello', new ExecutionContext(false))).toBe(true)
	expect(guarantee.compile('hel', 'lo')((value) => value === 'hello', new ExecutionContext(false))).toBe(true)
	expect(calls).toEqual([['hello'], ['hello', undefined], ['hel', 'lo']])
})

it('preserves literal domain value types in the generated acceptance callback', () => {
	const guarantee = Guarantee.finite((literal: 'hello' | 'world') => [literal] as const)
	const proof = guarantee.compile('hello')

	expectTypeOf<typeof proof>().toEqualTypeOf<ProofFn<Acceptance<'hello' | 'world'>>>()
	expect(proof((value) => value === 'hello', new ExecutionContext(false))).toBe(true)
	expect(proof((value) => value === 'world', new ExecutionContext(false))).toBe(false)
})

it('infers finite compiler arguments from the owning proof contract', () => {
	const guarantee: Guarantee<ProofCompiler<[literal: number], Acceptance<number>>> = Guarantee.finite((literal) => [
		literal,
	])

	expect(guarantee.compile(42)((value) => value === 42, new ExecutionContext(false))).toBe(true)
})

it('propagates finite domain compiler exceptions unchanged without retries', () => {
	const failure = new Error('Cannot compile finite domain')
	let calls = 0
	const guarantee = Guarantee.finite(() => {
		calls += 1
		throw failure
	})

	expect(calls).toBe(0)
	expect(() => guarantee.compile()).toThrow(failure)
	expect(calls).toBe(1)
})

it('propagates acceptance exceptions without retrying or visiting later values', () => {
	const failure = new Error('Cannot accept finite output')
	const visited: number[] = []
	const guarantee = Guarantee.finite(() => [10, 42, 50])
	const proof = guarantee.compile()

	expect(() =>
		proof((value) => {
			visited.push(value)
			if (value === 42) throw failure
			return true
		}, new ExecutionContext(false)),
	).toThrow(failure)
	expect(visited).toEqual([10, 42])
})

it('requires literal acceptance success rather than a forged truthy result', () => {
	const guarantee = Guarantee.finite(() => [42])

	expect(guarantee.compile()(() => 'accepted' as unknown as boolean, new ExecutionContext(false))).toBe(false)
})

it('retains only the proof compiler and exposes no runtime variant kind', () => {
	const compile = () => () => true
	const compare = Guarantee.compare(compile)
	const finite = Guarantee.finite(() => [42])

	expect('kind' in compare).toBe(false)
	expect('kind' in finite).toBe(false)
	expect(Reflect.set(compare, 'compile', () => () => false)).toBe(false)
	expect(compare.compile).toBe(compile)
	expect(compare.compile()()).toBe(true)
	expect(finite.compile()((value) => value === 42, new ExecutionContext(false))).toBe(true)
})

it('rejects async acceptance before creating its Promise unless async mode was selected', async () => {
	let operations = 0
	const accepts: Acceptance<number> = (value, ctx) =>
		ctx.execute(true, () => {
			operations += 1
			return Promise.resolve(value === 42)
		})
	const proof = Guarantee.finite(() => [42]).compile()

	expectTypeOf<typeof proof>().parameter(1).toEqualTypeOf<ExecutionContext<boolean>>()
	expect(() => proof(accepts, new ExecutionContext(false))).toThrow(/asynchronous operation/)
	expect(operations).toBe(0)
	expect(await proof(accepts, new ExecutionContext(true))).toBe(true)
	expect(operations).toBe(1)
})

it('awaits finite acceptance sequentially and stops before reading values after rejection', async () => {
	const values = [10, 2, 42]
	Object.defineProperty(values, 2, {
		get: () => {
			throw new Error('Must not read later values')
		},
	})
	const visited: number[] = []
	let active = 0
	const proof = Guarantee.finite(() => values).compile()
	const accepts: Acceptance<number> = (value, ctx) =>
		ctx.execute(true, async () => {
			expect(active).toBe(0)
			active += 1
			visited.push(value)
			await Promise.resolve()
			active -= 1
			return value >= 10
		})

	expect(await proof(accepts, new ExecutionContext(true))).toBe(false)
	expect(visited).toEqual([10, 2])
	expect(active).toBe(0)
})

it('reuses captured domains across execution modes while preserving sparse positions and duplicate identity', async () => {
	const value = { name: 'value' }
	const values = new Array<typeof value | undefined>(3)
	values[1] = value
	values[2] = value
	let compilations = 0
	const proof = Guarantee.finite(() => {
		compilations += 1
		return values
	}).compile()
	const visited: unknown[] = []

	expect(proof(() => true, new ExecutionContext(false))).toBe(true)
	expect(
		await proof(
			(value, ctx) =>
				ctx.execute(true, async () => {
					visited.push(value)
					return await Promise.resolve(true)
				}),
			new ExecutionContext(true),
		),
	).toBe(true)
	expect(visited).toEqual([undefined, value, value])
	expect(visited[1]).toBe(value)
	expect(visited[2]).toBe(value)
	expect(0 in values).toBe(false)
	expect(compilations).toBe(1)
})

it('preserves async empty-domain success, literal truth and rejection identity without retries', async () => {
	const ctx = new ExecutionContext(true)
	let checks = 0
	expect(
		await Guarantee.finite(() => []).compile()(() => {
			checks += 1
			throw new Error('Must not run')
		}, ctx),
	).toBe(true)
	expect(checks).toBe(0)
	expect(
		await Guarantee.finite(() => [42]).compile()(
			(_value, ctx) => ctx.execute(true, () => Promise.resolve('accepted' as unknown as boolean)),
			ctx,
		),
	).toBe(false)
	const failure = new Error('Cannot accept asynchronously')
	const visited: number[] = []
	await expect(
		Guarantee.finite(() => [10, 42, 50]).compile()(
			(value, ctx) =>
				ctx.execute(true, async () => {
					visited.push(value)
					await Promise.resolve()
					if (value === 42) throw failure
					return true
				}),
			ctx,
		),
	).rejects.toBe(failure)
	expect(visited).toEqual([10, 42])
})

it('evaluates large synchronous domains without recursion or Promise results', () => {
	const proof = Guarantee.finite(() => Array.from({ length: 20_000 }, (_value, index) => index)).compile()
	const result = proof((value) => value >= 0, new ExecutionContext(false))
	expectTypeOf<typeof result>().toEqualTypeOf<boolean>()
	expect(result).toBe(true)
})
