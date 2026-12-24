import { expect, it } from 'vitest'

import { Rule } from '../rule/index.js'
import type { Validator } from '../shared.js'
import { Schema } from './index.js'
import { bindSchema } from './shared.js'

it('returns a successful Schema validator primitive replacement', () => {
	const schema = Schema.from<number>('numeric', (value) =>
		typeof value === 'string' && Number.isFinite(Number(value))
			? { valid: true, value: Number(value) }
			: { valid: false, errors: [{ path: [], messages: ['Must be numeric'] }] },
	)
	const result = schema.validate('37')

	expect(result).toEqual({ valid: true, value: 37 })
})

it('returns a successful Schema validator replacement object by identity', () => {
	const submitted = ' raw '
	const replacement = { value: 37 }
	const schema = Schema.from<typeof replacement>('replacement', (_value) => ({ valid: true, value: replacement }))
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: true, value: replacement })
	if (result.valid) expect(result.value).toBe(replacement)
})

it('preserves replacement identities for equal-shape object and array outputs', () => {
	const submittedObject = { value: 37 }
	const replacementObject = { value: 37 }
	const objectResult = Schema.from<typeof replacementObject>('replacementObject', () => ({
		valid: true,
		value: replacementObject,
	})).validate(submittedObject)
	const submittedArray = [37]
	const replacementArray = [37]
	const arrayResult = Schema.from<number[]>('replacementArray', (value) =>
		Array.isArray(value) ? { valid: true, value: replacementArray } : { valid: false, errors: [] },
	).validate(submittedArray)

	expect(objectResult).toEqual({ valid: true, value: replacementObject })
	expect(arrayResult).toEqual({ valid: true, value: replacementArray })
	if (!objectResult.valid) throw new Error('Expected transformed object result')
	expect(objectResult.value).toBe(replacementObject)
	expect(arrayResult.valid).toBe(true)
	if (!arrayResult.valid) throw new Error('Expected transformed array result')
	expect(arrayResult.value).toBe(replacementArray)
})

it('preserves replacement object identity when values differ only by positive and negative zero', () => {
	const submitted = 0
	const replacement = -0
	const result = Schema.from<number>('negativeZero', (_value) => ({ valid: true, value: replacement })).validate(
		submitted,
	)

	expect(result).toEqual({ valid: true, value: replacement })
	if (result.valid) expect(Object.is(result.value, replacement)).toBe(true)
})

it('preserves returned object identity when no nested value changes', () => {
	const submitted = { text: 'original' }
	const schema = Schema.from<typeof submitted>('submitted', (_value) => ({ valid: true, value: submitted }))
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: true, value: submitted })
	if (result.valid) expect(result.value).toBe(submitted)
})

it('feeds each Rule the latest successful value and keeps that value after a returned failure', () => {
	const received: unknown[] = []
	const first = Rule.from({
		compile: () =>
			((value: unknown) => {
				received.push(value)
				return { valid: true, value: { stage: 1 } }
			}) satisfies Validator<unknown>,
	})
	const second = Rule.from({
		compile: () =>
			((value: unknown) => {
				received.push(value)
				return { valid: false, errors: [{ path: ['rule'], messages: ['rejected'] }] }
			}) satisfies Validator<unknown>,
	})
	const third = Rule.from({
		compile: () =>
			((value: unknown) => {
				received.push(value)
				return { valid: true, value: { stage: 2 } }
			}) satisfies Validator<unknown>,
	})
	const bound = bindSchema(
		Schema.from<unknown>('initial', () => ({ valid: true, value: { stage: 0 } })),
		{ first, second, third },
		{ type: 'value', arguments: [], descriptors: [] },
	)

	expect(bound.first().second().third().validate('raw input')).toEqual({
		valid: false,
		errors: [{ path: ['rule'], messages: ['rejected'] }],
	})
	expect(received).toEqual([{ stage: 0 }, { stage: 1 }, { stage: 1 }])
})

it('propagates each successful Rule output on success', () => {
	const received: unknown[] = []
	const advance = Rule.from({
		compile: () =>
			((value: unknown) => {
				received.push(value)
				return { valid: true, value: { stage: (value as { stage: number }).stage + 1 } }
			}) satisfies Validator<unknown>,
	})
	const bound = bindSchema(
		Schema.from<unknown>('initial', () => ({ valid: true, value: { stage: 0 } })),
		{ advance },
		{ type: 'value', arguments: [], descriptors: [] },
	)

	expect(bound.advance().advance().validate('raw input')).toEqual({ valid: true, value: { stage: 2 } })
	expect(received).toEqual([{ stage: 0 }, { stage: 1 }])
})

it('compiles each Rule once and runs every Rule while grouping messages by path', () => {
	let firstCompiles = 0
	let secondCompiles = 0
	const first = Rule.from({
		arguments: [],
		compile: () => {
			firstCompiles += 1
			return (() => ({
				valid: false,
				errors: [
					{ path: ['child'], messages: ['first', 'first'] },
					{ path: ['child', 0], messages: ['nested'] },
				],
			})) satisfies Validator<unknown>
		},
	})
	const second = Rule.from({
		arguments: [],
		compile: () => {
			secondCompiles += 1
			return (() => ({
				valid: false,
				errors: [
					{ path: ['child'], messages: ['second', 'second'] },
					{ path: ['child', 0], messages: ['nested second'] },
				],
			})) satisfies Validator<unknown>
		},
	})
	const bound = bindSchema(
		Schema.from<unknown>('accepted', () => ({ valid: true, value: 'accepted' })),
		{ first, second },
		{ type: 'value', arguments: [], descriptors: [] },
	)
	const firstOnly = bound.first()
	const authored = firstOnly.second()

	expect(firstCompiles).toBe(1)
	expect(secondCompiles).toBe(1)
	expect(authored).toBeInstanceOf(Schema)
	expect(authored).not.toBe(bound)
	expect(firstOnly.validate('input')).toEqual({
		valid: false,
		errors: [
			{ path: ['child'], messages: ['first', 'first'] },
			{ path: ['child', 0], messages: ['nested'] },
		],
	})
	expect(authored.validate('input')).toEqual({
		valid: false,
		errors: [
			{ path: ['child'], messages: ['first', 'first', 'second', 'second'] },
			{ path: ['child', 0], messages: ['nested', 'nested second'] },
		],
	})
	expect(firstCompiles).toBe(1)
	expect(secondCompiles).toBe(1)
})

it('skips Rules after base failure and propagates validator exceptions unchanged', () => {
	let validations = 0
	const rule = Rule.from({
		arguments: [],
		compile: () =>
			(() => {
				validations += 1
				return { valid: true, value: undefined }
			}) satisfies Validator<unknown>,
	})
	const rejecting = bindSchema(
		Schema.from<unknown>('rejecting', () => ({
			valid: false,
			errors: [{ path: ['child'], messages: ['invalid'] }],
		})),
		{ rule },
		{ type: 'value', arguments: [], descriptors: [] },
	).rule()
	expect(rejecting.validate('input')).toEqual({
		valid: false,
		errors: [{ path: ['child'], messages: ['invalid'] }],
	})
	expect(validations).toBe(0)

	const thrown = new Error('authored exception')
	const throws = Schema.from<unknown>('throws', () => {
		throw thrown
	})
	let caught: unknown
	try {
		throws.validate('input')
	} catch (error) {
		caught = error
	}
	expect(caught).toBe(thrown)
})
