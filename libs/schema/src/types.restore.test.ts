import { expect, it } from 'vitest'

import { Argument } from './arguments.js'
import { Guarantee } from './guarantees.js'
import { Language } from './languages.js'
import { Rule } from './rules.js'
import { Type } from './types.js'
import type { TypeAuthoring } from './types.js'
import type { UseFactory } from './uses.js'
import { assertPipe } from './utils.js'
import { ValidationError } from './validators.js'

const append = Rule.from<UseFactory<string, [suffix: string], false>>({
	guarantee: Guarantee.none(),
	arguments: [Argument.string()],
	async: false,
	compile: (suffix) => (value, ctx) => ctx.valid(String(value) + suffix),
})
const text = Type.from<TypeAuthoring<string, [], false, { append: typeof append }>>({
	guarantee: Guarantee.none(),
	arguments: [],
	async: false,
	compile: () => (value, ctx) => ctx.valid(String(value)),
	rules: { append },
})
const language = Language.from({ types: {}, codecs: {} })

it('restores registered Use recipes without compiling or binding validators', () => {
	let compilations = 0
	const counted = Type.from<TypeAuthoring<string, [], false, { append: typeof append }>>({
		guarantee: Guarantee.none(),
		arguments: [],
		async: false,
		compile: () => {
			compilations += 1
			return (value, ctx) => ctx.valid(String(value))
		},
		rules: { append },
	})
	const recipe = assertPipe(counted.restorePipe('text', language), {
		type: 'text',
		uses: [{ type: 'append', arguments: ['!'] }],
	})
	expect(recipe).toMatchObject({ type: 'text', arguments: [], uses: [{ type: 'append', arguments: ['!'] }] })
	expect(compilations).toBe(0)
})

it.each(['missing', 'toString', 'constructor', '__proto__'])('rejects unregistered Use names: %s', (type) => {
	expect(() =>
		assertPipe(text.restorePipe('text', language), {
			type: 'text',
			uses: [{ type, arguments: ['!'] }],
		}),
	).toThrow(ValidationError)
})

it('rejects duplicate Uses in a Type recipe', () => {
	expect(() =>
		assertPipe(text.restorePipe('text', language), {
			type: 'text',
			uses: [
				{ type: 'append', arguments: ['!'] },
				{ type: 'append', arguments: ['?'] },
			],
		}),
	).toThrow(ValidationError)
})

it('projects only declared recipe fields at the Type and Use levels', () => {
	const recipe = assertPipe(text.restorePipe('text', language), {
		type: 'text',
		async: true,
		uses: [{ type: 'append', arguments: ['!'], async: true }],
	})
	expect(Object.hasOwn(recipe, 'async')).toBe(false)
	expect(Object.hasOwn(recipe.uses![0]!, 'async')).toBe(false)
})
