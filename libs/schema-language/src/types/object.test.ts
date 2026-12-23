import { Schema } from '@gorchestra/schema'
import { expect, it } from 'vitest'

import { objectType } from './object.js'

it('preserves transformed and defaulted own __proto__ fields without changing the output prototype', () => {
	const field = Schema.from<string>((value) => ({
		valid: true,
		value: typeof value === 'string' ? value.trim() : 'default',
	}))
	const schema = objectType.compile(Object.fromEntries([['__proto__', field]]))
	const supplied = Object.fromEntries([['__proto__', ' value ']])
	for (const [input, expected] of [
		[supplied, 'value'],
		[{}, 'default'],
	] as const) {
		const result = schema.validate(input)
		expect(result.valid).toBe(true)
		if (!result.valid) throw new Error('Expected a successful transformed object')
		expect(Object.hasOwn(result.value, '__proto__')).toBe(true)
		expect(Reflect.get(result.value, '__proto__')).toBe(expected)
		expect(Object.getPrototypeOf(result.value)).toBe(Object.getPrototypeOf(input))
	}
	expect(Reflect.get(supplied, '__proto__')).toBe(' value ')
})
