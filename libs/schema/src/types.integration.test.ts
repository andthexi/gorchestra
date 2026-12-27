import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from './arguments.js'
import { ExecutionContext } from './execution.js'
import { Guarantee } from './guarantees.js'
import { Rule } from './rules.js'
import type { Schema, SchemaChain, SchemaFactory } from './schemas.js'
import { Type } from './types.js'
import type { UseFactory } from './uses.js'

const minimum = Rule.from<UseFactory<string, [minimum: number], false>>({
	guarantee: Guarantee.none(),
	label: 'Minimum length',
	arguments: [Argument.number({ label: 'Minimum' })],
	async: false,
	compile: (minimum) => (value, ctx) =>
		typeof value === 'string' && value.length >= minimum
			? ctx.valid(value)
			: ctx.invalid([{ path: [], messages: ['Too short'] }]),
})
it('preserves composite binding through metadata, Rule chaining, and Language reconstruction', async () => {
	const { Language } = await import('./languages.js')
	type Authoring = <Async extends boolean>(
		child: Schema<string, Record<never, never>, Async>,
	) => SchemaChain<string, { min: UseFactory<string, [minimum: number, message?: string], false> }, Async>
	let validations = 0
	const deferred = Type.from<SchemaFactory<string, [], true>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: true,
		compile: () => async (value, ctx) => {
			validations += 1
			return ctx.valid(
				String(await Promise.resolve(value))
					.trim()
					.toUpperCase(),
			)
		},
	})
	const composite = Type.composite<Authoring>(
		{
			guarantee: Guarantee.none(),
			label: 'Original',
			arguments: [Argument.schema<string, boolean>()],
			async: false,
			rules: { min: minimum },
			compile: (child) => (value, ctx) => ctx.run(child, value),
		},
		(child) => child.async,
	)
	const copied = composite.metadata({ label: 'Copy' }).metadata({ description: 'Delegates' })
	const language = Language.from({ types: { deferred, composite: copied }, codecs: {} })
	const factories = language.compile()
	const base = factories.composite(factories.deferred())
	const schema = base.min(2).metadata({ label: 'Complete' })
	const restored = language.restore(schema.describe())
	expectTypeOf<typeof schema.async>().toEqualTypeOf<true>()
	expectTypeOf<typeof schema.validate>().toEqualTypeOf<never>()
	expectTypeOf<Parameters<typeof factories.composite>>().toEqualTypeOf<
		[child: Schema<string, Record<never, never>, boolean>]
	>()
	expect(copied.rules.min).toBe(minimum)
	expect(copied.rules).not.toBe(composite.rules)
	expect(composite.describe().label).toBe('Original')
	expect(copied.describe().label).toBe('Copy')
	expect(copied.describe().description).toBe('Delegates')
	expect(schema.async).toBe(true)
	expect(restored.async).toBe(true)
	expect(restored.describe()).toEqual(schema.describe())
	expect(validations).toBe(0)
	expect(() => Reflect.apply(schema.assert, schema, [' ab '])).toThrow(/asynchronous Use/)
	expect(validations).toBe(0)
	expect(await restored.assertAsync(' ab ')).toBe('AB')
	expect(await schema.assertAsync(' ab ')).toBe('AB')
	expect(await schema.validateAsync(' a ')).toMatchObject({
		valid: false,
		error: { errors: [{ path: [], messages: ['Too short'] }] },
	})
	expect(base.min(1).describe().uses).toEqual([{ type: 'min', arguments: [1] }])
})

it('carries composite definition knowledge through metadata and reconstruction without executing it', async () => {
	const { Language } = await import('./languages.js')
	const bindings: string[] = []
	let proofs = 0
	const composite = Type.composite<SchemaFactory<string, [value: string], false>>(
		{
			arguments: [Argument.string()],
			async: false,
			compile: (value) => (_input, ctx) => ctx.valid(value),
			guarantee: Guarantee.finite((value) => {
				proofs += 1
				return [value]
			}),
		},
		(value) => {
			bindings.push(value)
			return false
		},
	)
	const copy = composite.metadata({ label: 'Copy' })
	const language = Language.from({ types: { literal: copy }, codecs: {} })
	const schema = language.compile().literal('hey')
	const restored = language.restore(schema.describe())
	expect(copy.guarantee).toBe(composite.guarantee)
	expect(bindings).toEqual(['hey', 'hey'])
	expect(proofs).toBe(2)
	expect(schema.assert('ignored')).toBe('hey')
	expect(await restored.assertAsync('ignored')).toBe('hey')
	expect(copy.describe()).toEqual({ ...composite.describe(), label: 'Copy' })
	expect(schema.describe()).toEqual({ type: 'literal', arguments: ['hey'] })
	expect(restored.describe()).toEqual(schema.describe())
	expect(copy.guarantee.compile('hey')((value) => value === 'hey', new ExecutionContext(false))).toBe(true)
	expect(proofs).toBe(3)
})
