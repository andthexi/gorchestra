import { v } from 'valleyed'
import { expect, expectTypeOf, it } from 'vitest'

import { Argument } from './arguments.js'
import { Language } from './languages.js'
import { Rule, type RuleApplication } from './rules.js'
import type { Schema, SchemaDescription, SchemaFactory } from './schemas.js'
import { Type, type TypeApplication } from './types.js'

const childType = Type.from<SchemaFactory<string, [], false>>({
	arguments: [],
	async: false,
	compile: () => (value, ctx) => ctx.valid(String(value)),
})
const child = childType.author('child')()

class ChildLanguage extends Language<{ child: typeof childType }, Record<never, never>> {
	readonly received: SchemaDescription[] = []
	readonly restored: Schema<unknown, Record<never, never>, boolean>[] = []
	constructor() {
		super({ child: childType }, {})
	}
	override restore(recipe: SchemaDescription) {
		this.received.push(recipe)
		const schema = super.restore(recipe)
		this.restored.push(schema)
		return schema
	}
}

it('rejects invalid argument counts before restoring child Schemas', () => {
	const rule = Rule.from<SchemaFactory<string, [child: typeof child, minimum: number, message?: string], false>>({
		arguments: [Argument.schema<string>(), Argument.number(), Argument.optional(Argument.string())],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const language = new ChildLanguage()
	const childRecipe = { ...child.describe(), arguments: [] }
	const pipe = rule.restorePipe('rule', language)

	expect(() => v.assert(pipe, { type: 'rule', arguments: [] })).toThrow(
		expect.objectContaining({
			messages: expect.arrayContaining([
				expect.objectContaining({ message: 'Missing required Rule arguments' }),
			]) as unknown,
		}),
	)
	expect(() => v.assert(pipe, { type: 'rule', arguments: [childRecipe] })).toThrow(
		expect.objectContaining({
			messages: expect.arrayContaining([
				expect.objectContaining({ message: 'Missing required Rule arguments' }),
			]) as unknown,
		}),
	)
	expect(() => v.assert(pipe, { type: 'rule', arguments: [childRecipe, 3, undefined, 'extra'] })).toThrow(
		expect.objectContaining({
			messages: expect.arrayContaining([
				expect.objectContaining({ message: 'Too many Rule arguments' }),
			]) as unknown,
		}),
	)
	expect(language.received).toHaveLength(0)
	const restored = v.assert(pipe, { type: 'rule', arguments: [childRecipe, 3] })
	expectTypeOf<typeof restored>().toEqualTypeOf<RuleApplication>()
	expect(restored.arguments?.[0]).toBe(language.restored[0])
	expect(restored.arguments?.[1]).toBe(3)
	expect(language.received).toHaveLength(1)
})

it('validates supplied values and sparse entries while preserving optional omission', () => {
	const required = Rule.from<SchemaFactory<string, [minimum: number, message?: string], false>>({
		arguments: [Argument.number(), Argument.optional(Argument.string())],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const optional = Rule.from<SchemaFactory<string, [message?: string], false>>({
		arguments: [Argument.optional(Argument.string())],
		async: false,
		compile: () => (value, ctx) => ctx.valid(String(value)),
	})
	const language = Language.from({ types: {}, codecs: {} })
	const requiredPipe = required.restorePipe('required', language)
	const optionalPipe = optional.restorePipe('optional', language)

	expect(() => v.assert(requiredPipe, { type: 'required', arguments: ['3'] })).toThrow()
	expect(() => v.assert(requiredPipe, { type: 'required', arguments: [3, 4] })).toThrow()
	expect(() => v.assert(requiredPipe, { type: 'required', arguments: new Array<unknown>(1) })).toThrow()
	expect(v.assert(optionalPipe, { type: 'optional', arguments: [] }).arguments).toEqual([])
	const explicit = v.assert(optionalPipe, { type: 'optional', arguments: [undefined] }).arguments!
	expect(explicit).toEqual([undefined])
	expect(0 in explicit).toBe(true)
})

it('inherits nested argument restoration through Type metadata copies without compiling', () => {
	type Entries = readonly Record<string, typeof child | undefined>[]
	let compilations = 0
	const type = Type.from<SchemaFactory<string, [entries: Entries], false>>({
		arguments: [Argument.list(Argument.record(Argument.optional(Argument.schema<string>())))],
		async: false,
		compile: (entries) => {
			compilations += 1
			return (value, ctx) => ctx.valid(`${entries.length}:${String(value)}`)
		},
	})
	const copy = type.metadata({ label: 'Copied' })
	const childRecipe = { ...child.describe(), arguments: [] }
	const supplied = [[{ present: childRecipe, missing: undefined }]]
	const language = new ChildLanguage()
	const restoredRecipe = v.assert(copy.restorePipe('entries', language), { type: 'entries', arguments: supplied })
	expect(language.received[0]).toBe(childRecipe)
	expect(language.received).toHaveLength(1)
	const restored = restoredRecipe.arguments!

	expectTypeOf<typeof restoredRecipe>().toEqualTypeOf<TypeApplication>()
	expect(restored).toEqual([[{ present: language.restored[0], missing: undefined }]])
	expect((restored[0] as Entries)[0]?.present).toBe(language.restored[0])
	expect(restored).not.toBe(supplied)
	expect(restored[0]).not.toBe(supplied[0])
	expect(compilations).toBe(0)
	const schema = copy.author('entries')(restored[0] as Entries)
	expect(compilations).toBe(1)
	expect(schema.describe().arguments).toEqual([[{ present: child.describe(), missing: undefined }]])
	expect(schema.validate('value')).toEqual({ valid: true, value: '1:value' })
})
