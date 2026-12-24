import { expect, expectTypeOf, it } from 'vitest'

import type { Validator } from '../shared.js'
import { Schema } from './index.js'
import type { Infer } from './types.js'

type Person = { name: string; age: number }
type Recursive = { readonly person: Person; readonly next?: Recursive }
type BrandedString = string & { readonly __brand: unique symbol }

class NominalPerson {
	readonly #identity = 'nominal'
	readonly person: Person = { name: 'Ada', age: 37 }

	identity(): string {
		return this.#identity
	}
}

type Builtins = {
	date: Date
	pattern: RegExp
	failure: Error
	map: Map<string, Person>
	set: Set<Person>
	promise: Promise<Person>
}

type DeepValue = {
	readonly optional?: Person
	readonly tuple: readonly [Person, number?, ...Person[]]
	readonly list: readonly Person[]
	readonly union: { kind: 'person'; person: Person } | { kind: 'empty' }
}

type ExpectedDeep = {
	readonly optional?: { name: string; age: number }
	readonly tuple: readonly [{ name: string; age: number }, number?, ...{ name: string; age: number }[]]
	readonly list: readonly { name: string; age: number }[]
	readonly union: { kind: 'person'; person: { name: string; age: number } } | { kind: 'empty' }
}

it('preserves deep value modifiers and retains the original nested payload', () => {
	const person: Person = { name: 'Ada', age: 37 }
	const submitted: DeepValue = {
		optional: person,
		tuple: [person, 1, person],
		list: [person],
		union: { kind: 'person', person },
	}
	const schema = Schema.from<DeepValue>('deep', (value) =>
		value === submitted
			? { valid: true, value: submitted }
			: { valid: false, errors: [{ path: [], messages: ['Unexpected payload'] }] },
	)
	expectTypeOf<Infer<typeof schema>>().toEqualTypeOf<ExpectedDeep>()
	const checked = schema.validate(submitted)
	expect(checked.valid).toBe(true)
	if (!checked.valid) throw new Error('Expected accepted deep value')
	expect(checked.value).toBe(submitted)
	expect(checked.value.tuple[0]).toBe(person)
	expect(schema.validate({})).toEqual({ valid: false, errors: [{ path: [], messages: ['Unexpected payload'] }] })
})

it('describes standalone Schemas with their supplied name and retains the name in subclasses', () => {
	class NamedSchema<Value> extends Schema<Value> {
		static override from<Value>(name: string, validator: Validator<Value>): NamedSchema<Value> {
			return new NamedSchema<Value>(name, validator)
		}
	}
	const standalone = Schema.from<string>('standalone', (value) => ({ valid: true, value: value as string }))
	const subclass = NamedSchema.from<number>('subclass', (value) => ({ valid: true, value: value as number }))
	expect(standalone.describe()).toEqual({ type: 'standalone' })
	expect(subclass.describe()).toEqual({ type: 'subclass' })
	const copied = subclass.metadata({ label: 'Copied' })
	expect(copied).toBeInstanceOf(NamedSchema)
	expect(copied.describe()).toEqual({ type: 'subclass', label: 'Copied' })
})

it('retains brands, nominal and callable identities, builtins and recursive values', () => {
	const person: Person = { name: 'Ada', age: 37 }
	const nominal = new NominalPerson()
	const callable = (_person: Person): Date => new Date(0)
	const builtins: Builtins = {
		date: new Date(0),
		pattern: /person/u,
		failure: new Error('example'),
		map: new Map([['person', person]]),
		set: new Set([person]),
		promise: Promise.resolve(person),
	}
	const recursive: Recursive = { person, next: { person } }
	const values = { nominal, callable, builtins, recursive }
	const schema = Schema.from<typeof values>('values', (value) => ({ valid: true, value: value as typeof values }))
	expectTypeOf<Infer<Schema<BrandedString>>>().toEqualTypeOf<BrandedString>()
	expectTypeOf<Infer<Schema<NominalPerson>>>().toEqualTypeOf<NominalPerson>()
	expectTypeOf<Infer<Schema<(person: Person) => Date>>>().toEqualTypeOf<(person: Person) => Date>()
	expectTypeOf<Infer<Schema<Builtins>>>().toEqualTypeOf<Builtins>()
	expectTypeOf<Infer<Schema<Recursive>>>().toEqualTypeOf<Recursive>()
	expectTypeOf<Infer<Schema<unknown>>>().toEqualTypeOf<unknown>()
	expectTypeOf<Infer<Schema<never>>>().toEqualTypeOf<never>()
	expectTypeOf<Infer<string>>().toEqualTypeOf<never>()
	const checked = schema.validate(values)
	if (!checked.valid) throw new Error('Expected accepted value identities')
	expect(checked.value).toBe(values)
	expect(checked.value.nominal).toBe(nominal)
	expect(checked.value.nominal.identity()).toBe('nominal')
	expect(checked.value.callable).toBe(callable)
	expect(checked.value.builtins.map.get('person')).toBe(person)
	expect(checked.value.builtins.promise).toBe(builtins.promise)
	expect(checked.value.recursive.next).toBe(recursive.next)
})
