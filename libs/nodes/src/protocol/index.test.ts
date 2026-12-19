import { v } from 'valleyed'
import { expect, it } from 'vitest'

import { strictObjectPipe } from './index'

const strictPipe = strictObjectPipe({
	count: v.string().pipe((value) => value.length),
	label: v.optional(v.number().pipe((value) => String(value))),
	fallback: v.defaults(v.string(), 'default'),
})

it('accepts direct, empty, and nested branch shapes', () => {
	expect(v.validate(strictPipe, { count: 'four' })).toEqual({
		valid: true,
		value: { count: 4, label: undefined, fallback: 'default' },
	})
	const direct = strictObjectPipe({ value: v.string() })
	const empty = strictObjectPipe({})
	const nested = strictObjectPipe({ inner: strictObjectPipe({ value: v.string() }) })

	expect(v.validate(direct, { value: 'ok' })).toEqual({ valid: true, value: { value: 'ok' } })
	expect(v.validate(empty, {})).toEqual({ valid: true, value: {} })
	expect(v.validate(nested, { inner: { value: 'ok' } })).toEqual({
		valid: true,
		value: { inner: { value: 'ok' } },
	})
})

it('keeps optional omission, native explicit undefined acceptance, and field transforms', () => {
	const pipe = strictObjectPipe({
		count: v.string().pipe((value) => value.length),
		label: v.optional(v.number().pipe((value) => String(value))),
		fallback: v.defaults(v.string(), 'default'),
	})

	expect(v.validate(pipe, { count: 'four' })).toEqual({
		valid: true,
		value: { count: 4, label: undefined, fallback: 'default' },
	})
	expect(v.validate(pipe, { count: 'four', label: 7, fallback: 'given' })).toEqual({
		valid: true,
		value: { count: 4, label: '7', fallback: 'given' },
	})
	expect(v.validate(pipe, { count: 'four', label: undefined })).toEqual({
		valid: true,
		value: { count: 4, label: undefined, fallback: 'default' },
	})
})

it('rejects non-exact records before getters or authored field transforms run', () => {
	let transforms = 0
	let getterCalls = 0
	const pipe = strictObjectPipe({
		value: v.string().pipe((value) => {
			transforms += 1
			return value.toUpperCase()
		}),
	})
	const accessor = { value: 'ok' }
	Object.defineProperty(accessor, 'extra', {
		enumerable: true,
		get() {
			getterCalls += 1
			return 'unexpected'
		},
	})
	const accessorValue = { value: 'ok' }
	Object.defineProperty(accessorValue, 'value', {
		enumerable: true,
		get() {
			getterCalls += 1
			return 'ok'
		},
	})
	const symbolKey = Symbol('extra')
	const withSymbol = { value: 'ok', [symbolKey]: true }
	const nonEnumerable = { value: 'ok' }
	Object.defineProperty(nonEnumerable, 'extra', { enumerable: false, value: true })

	for (const input of [
		{ value: 'ok', extra: true },
		accessor,
		accessorValue,
		withSymbol,
		nonEnumerable,
		Object.assign(Object.create({ inherited: true }) as object, { value: 'ok' }),
	]) {
		expect(v.validate(pipe, input).valid).toBe(false)
	}

	expect(getterCalls).toBe(0)
	expect(transforms).toBe(0)
})

it('preserves branch acceptance of an explicitly undefined value when it is not optional', () => {
	const pipe = strictObjectPipe({ value: v.custom<unknown>(() => true) })

	expect(v.validate(pipe, { value: undefined })).toEqual({ valid: true, value: { value: undefined } })
})
