import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Guarantee, type GuaranteeView, type SchemaComparison } from '../guarantee/index.js'
import { Language } from '../language/index.js'
import { Rule } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import type { Infer, SchemaWithRules } from '../schema/types.js'
import type { ValidationResult, Validator } from '../shared.js'
import { Type } from '../type/index.js'

function valid<Value>(value: Value): ValidationResult<Value> {
	return { valid: true, value }
}

function invalid(...messages: string[]): ValidationResult<never> {
	return { valid: false, errors: [{ path: [], messages }] }
}

const minimum = Rule.from({
	arguments: [Argument.number()],
	compile:
		(length: number): Validator<string> =>
		(value) =>
			typeof value === 'string' && value.length >= length ? valid(value) : invalid('Too short'),
	guarantee: (required, provided) => provided[0] >= required[0],
})

type TextRules = { min: typeof minimum }
type TextAuthoring = () => SchemaWithRules<Schema<string, TextRules>, TextRules>

function textType(onCompare: () => void = () => undefined) {
	return Type.from<TextAuthoring, TextRules>({
		rules: { min: minimum },
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
		guarantee: Guarantee.compare((required, provided) => {
			onCompare()
			return required.type === provided.type
		}),
	})
}

function literalType() {
	return Type.from({
		arguments: [Argument.unknown()],
		guarantee: Guarantee.domain<readonly [unknown]>(([literal]) => [literal]),
		compile:
			(literal: unknown): Validator<unknown> =>
			(value) =>
				Object.is(value, literal) ? valid(value) : invalid('Different literal'),
	})
}

it('uses the provided exhaustive domain and validates both complete Schemas', () => {
	let typeComparisons = 0
	let ruleComparisons = 0
	const min = Rule.from({
		arguments: [Argument.number()],
		compile:
			(length: number): Validator<string> =>
			(value) =>
				typeof value === 'string' && value.length >= length ? valid(value) : invalid('Too short'),
		guarantee: (required, provided) => {
			ruleComparisons += 1
			return provided[0] >= required[0]
		},
	})
	type LocalRules = { min: typeof min }
	type TextAuthoring = () => SchemaWithRules<Schema<string, LocalRules>, LocalRules>
	type FiniteAuthoring = (values: readonly string[]) => SchemaWithRules<Schema<string, LocalRules>, LocalRules>
	const text = Type.from<TextAuthoring, LocalRules>({
		rules: { min },
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
		guarantee: Guarantee.compare(() => {
			typeComparisons += 1
			return true
		}),
	})
	const finite = Type.from<FiniteAuthoring, LocalRules>({
		arguments: [Argument.list(Argument.string())],
		rules: { min },
		guarantee: Guarantee.domain<readonly [readonly string[]]>(([values]) => values),
		compile:
			(_values: readonly string[]): Validator<string> =>
			(value) =>
				typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	const empty = Type.from({
		guarantee: Guarantee.domain<readonly []>(() => []),
		compile: (): Validator<unknown> => (value) => valid(value),
	})
	const language = Language.from({ text, finite, empty })
	const s = language.compile()

	expect(
		s
			.text()
			.min(5)
			.guarantee(s.finite(['hi', 'hello']).min(3)),
	).toBe(true)
	expect(
		s
			.text()
			.min(5)
			.guarantee(s.finite(['hi', 'hello'])),
	).toBe(false)
	expect(
		s
			.text()
			.min(100)
			.guarantee(s.finite(['hi']).min(3)),
	).toBe(true)
	expect(s.text().min(100).guarantee(s.empty())).toBe(true)
	expect(typeComparisons).toBe(0)
	expect(ruleComparisons).toBe(0)
})

it('uses the required Type callback only when no provided domain is available', () => {
	let calls = 0
	const required = textType(() => {
		calls += 1
	})
	const provided = Type.from({
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	const missing = Type.from({ compile: (): Validator<string> => () => valid('') })
	const domainOnly = Type.from({
		guarantee: Guarantee.domain<readonly []>(() => ['value']),
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	const s = Language.from({ required, provided, missing, domainOnly }).compile()

	expect(s.required().guarantee(s.provided())).toBe(false)
	expect(s.required().guarantee(s.required())).toBe(true)
	expect(s.missing().guarantee(s.missing())).toBe(false)
	expect(s.domainOnly().guarantee(s.provided())).toBe(false)
	expect(calls).toBe(2)
})

it('preserves domain semantics through Rule chaining, metadata, and Language restoration', () => {
	let domainCalls = 0
	const min = Rule.from({
		arguments: [Argument.number()],
		compile:
			(length: number): Validator<string> =>
			(value) =>
				typeof value === 'string' && value.length >= length ? valid(value) : invalid('Too short'),
		guarantee: (_required, _provided) => true,
	})
	type LocalRules = { min: typeof min }
	type TextAuthoring = () => SchemaWithRules<Schema<string, LocalRules>, LocalRules>
	const text = Type.from<TextAuthoring, LocalRules>({
		rules: { min },
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	type DomainAuthoring = (value: string) => SchemaWithRules<Schema<string, LocalRules>, LocalRules>
	const domain = Type.from<DomainAuthoring, LocalRules>({
		arguments: [Argument.string()],
		rules: { min },
		guarantee: Guarantee.domain<readonly [string]>(([value]) => {
			domainCalls += 1
			return [value]
		}),
		compile:
			(expected: string): Validator<string> =>
			(value) =>
				typeof value === 'string' && Object.is(value, expected) ? valid(value) : invalid('Different text'),
	})
	const language = Language.from({ text, domain })
	const s = language.compile()
	const authored = s.domain('hello').min(3).metadata({ label: 'Greeting', description: '' })

	expect(domainCalls).toBe(1)
	expect(authored.describe()).toEqual({
		type: 'domain',
		arguments: ['hello'],
		rules: [{ type: 'min', arguments: [3] }],
		label: 'Greeting',
		description: '',
	})
	const restored = language.restore(JSON.parse(JSON.stringify(authored.describe())) as unknown)
	expect(restored.describe()).toEqual(authored.describe())
	expect(restored).toBeInstanceOf(Schema)
	expect(domainCalls).toBe(2)
	expect(s.text().min(5).guarantee(restored)).toBe(true)
})

it('retains generic child inference and recursively compares nested schemas across Types', () => {
	const text = textType()
	const number = Type.from({
		compile: (): Validator<number> => (value) =>
			typeof value === 'number' ? valid(value) : invalid('Expected number'),
		guarantee: Guarantee.compare((required, provided) => required.type === provided.type),
	})
	type WrapperAuthoring = <Value>(child: Schema<Value>) => Schema<readonly Value[]>
	type UnrelatedAuthoring = <Value>(child: Schema<Value>) => Schema<readonly Value[]>
	const wrapper = Type.from<WrapperAuthoring>({
		arguments: [Argument.schema()],
		guarantee: Guarantee.compare<[GuaranteeView<readonly [Schema<unknown>]>, GuaranteeView, SchemaComparison]>(
			(required, provided, compare) => {
				if (required.type !== provided.type) return false
				const child = provided.arguments[0]
				return child instanceof Schema && compare(required.arguments[0], child)
			},
		),
		compile:
			<Value>(child: Schema<Value>): Validator<readonly Value[]> =>
			(value) => {
				if (!Array.isArray(value)) return invalid('Expected a list')
				return value.every((item) => child.validate(item).valid)
					? valid(value as readonly Value[])
					: invalid('Invalid list item')
			},
	})
	const unrelated = Type.from<UnrelatedAuthoring>({
		arguments: [Argument.schema()],
		guarantee: Guarantee.compare(() => false),
		compile:
			<Value>(_child: Schema<Value>): Validator<readonly Value[]> =>
			(value) =>
				Array.isArray(value) ? valid(value as readonly Value[]) : invalid('Expected a list'),
	})
	const s = Language.from({ text, number, wrapper, unrelated }).compile()
	const textList = s.wrapper(s.text())
	const nested = s.wrapper(textList)
	const numberList = s.wrapper(s.number())

	expectTypeOf<Infer<typeof textList>>().toEqualTypeOf<readonly string[]>()
	expectTypeOf<Infer<typeof nested>>().toEqualTypeOf<readonly (readonly string[])[]>()
	expectTypeOf<Infer<typeof numberList>>().toEqualTypeOf<readonly number[]>()
	expect(nested.guarantee(s.wrapper(s.wrapper(s.text())))).toBe(true)
	expect(textList.guarantee(numberList)).toBe(false)
	expect(textList.guarantee(s.unrelated(s.text()))).toBe(false)
	expect(textList.validate(['one', 'two']).valid).toBe(true)
	expect(textList.validate(['one', 2]).valid).toBe(false)
})

it('compiles Type guarantee descriptors once and keeps the original callback callable after revocation', () => {
	let reads = 0
	let calls = 0
	const callback = (required: GuaranteeView<readonly []>, provided: GuaranteeView) => {
		calls += 1
		return provided.type === required.type
	}
	const descriptor = Proxy.revocable(Guarantee.compare(callback), {
		get(target, key, receiver) {
			if (key === 'definition') reads += 1
			return Reflect.get(target, key, receiver) as unknown
		},
	})
	const text = Type.from({
		guarantee: descriptor.proxy,
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	const other = Type.from({
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	const s = Language.from({ text, other }).compile()

	expect(reads).toBe(1)
	expect(text.guarantee).toBe(callback)
	descriptor.revoke()
	const required = s.text()
	const provided = s.text()
	const different = s.other()

	expect(required.guarantee(provided)).toBe(true)
	expect(required.guarantee(different)).toBe(false)
	expect(calls).toBe(2)
	expect(reads).toBe(1)
})

it('keeps literal arguments by identity and rejects values needing an explicit codec', () => {
	const literal = literalType()
	const language = Language.from({ literal })
	const s = language.compile()
	const object = { nested: ['value'] }
	const array = ['value', 42]
	const cyclic: { self?: unknown } = {}
	cyclic.self = cyclic
	const values: readonly unknown[] = [
		'hello',
		42,
		true,
		null,
		undefined,
		-0,
		NaN,
		Infinity,
		42n,
		Symbol('value'),
		object,
		array,
		new Date(0),
		new Map([['value', 1]]),
		() => 1,
		cyclic,
	]

	for (const value of values) {
		const schema = s.literal(value)
		expect(schema.validate(value).valid).toBe(true)
		expect(schema.guarantee(s.literal(value))).toBe(true)
	}
	expect(s.literal(-0).validate(0).valid).toBe(false)
	expect(s.literal(NaN).validate(NaN).valid).toBe(true)
	expect(s.literal(object).validate({ nested: ['value'] }).valid).toBe(false)
	expect(s.literal(array).validate(['value', 42]).valid).toBe(false)

	for (const value of ['hello', 42, true, null, object, array]) {
		const description = s.literal(value).describe()
		const restored = language.restore(JSON.parse(JSON.stringify(description)) as unknown)
		expect(restored.describe()).toEqual(description)
		if (value === null || typeof value !== 'object') expect(restored.validate(value).valid).toBe(true)
	}
	for (const value of [undefined, -0, NaN, Infinity, 42n, Symbol('x'), new Date(0), new Map(), () => 1, cyclic]) {
		expect(() => s.literal(value).describe()).toThrow()
	}
})

it('propagates exceptions thrown by authored guarantee callbacks unchanged', () => {
	const thrown = new Error('guarantee failed')
	const required = Type.from({
		compile: (): Validator<unknown> => (value) => valid(value),
		guarantee: Guarantee.compare((): boolean => {
			throw thrown
		}),
	})
	const provided = Type.from({ compile: (): Validator<unknown> => (value) => valid(value) })
	const s = Language.from({ required, provided }).compile()
	let caught: unknown

	try {
		s.required().guarantee(s.provided())
	} catch (error) {
		caught = error
	}

	expect(caught).toBe(thrown)
})

it('fails conservatively when an authored comparison ignores an unresolved recursive proof', () => {
	const required = Type.from({
		guarantee: Guarantee.compare((_required, _provided, compare) => {
			compare(_required.schema, _provided.schema)
			return true
		}),
		compile: (): Validator<unknown> => (value) => valid(value),
	})
	const provided = Type.from({ compile: (): Validator<unknown> => (value) => valid(value) })
	const s = Language.from({ required, provided }).compile()

	expect(s.required().guarantee(s.provided())).toBe(false)
})

it('supports Type guarantees through Language factories', () => {
	const domain = Type.from({
		arguments: [Argument.string()],
		guarantee: Guarantee.domain<readonly [string]>(([value]) => [value]),
		compile:
			(_value: string): Validator<string> =>
			(value) =>
				typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	const compareType = Type.from({
		guarantee: Guarantee.compare((_required, provided) => provided.type === _required.type),
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	const s = Language.from({ domain, compareType }).compile()
	const required = s.compareType()
	const provided = s.compareType()

	expect(required.guarantee(provided)).toBe(true)
	expect(required.guarantee(s.domain('hello'))).toBe(true)
})

it('rejects repeated references during portable literal serialization', () => {
	const literal = literalType()
	const shared = { value: 1 }
	const aliased = { first: shared, second: shared }
	const s = Language.from({ literal }).compile()

	expect(() => s.literal(aliased).describe()).toThrow()
})

it('checks recursive Types and Rule proof behavior across different outer Types', () => {
	const innerType = Type.from({
		guarantee: Guarantee.compare((_required, provided) => provided.type === _required.type),
		compile: (): Validator<string> => (value) =>
			typeof value === 'string' ? valid(value) : invalid('Expected text'),
	})
	type OuterAuthoring = <Value>(child: Schema<Value>) => Schema<readonly Value[]>
	const outer = Type.from<OuterAuthoring>({
		arguments: [Argument.schema()],
		guarantee: Guarantee.compare<[GuaranteeView<readonly [Schema<unknown>]>, GuaranteeView, SchemaComparison]>(
			(required, provided, compare) => {
				const child = provided.arguments[0]
				return child instanceof Schema && compare(required.arguments[0], child)
			},
		),
		compile:
			<Value>(child: Schema<Value>): Validator<readonly Value[]> =>
			(value) =>
				Array.isArray(value) && value.every((item) => child.validate(item).valid)
					? valid(value as readonly Value[])
					: invalid('Invalid list'),
	})
	const s = Language.from({ inner: innerType, outer }).compile()

	expect(s.outer(s.inner()).guarantee(s.outer(s.inner()))).toBe(true)
	expect(s.outer(s.inner()).guarantee(s.outer(s.outer(s.inner())))).toBe(false)
})
