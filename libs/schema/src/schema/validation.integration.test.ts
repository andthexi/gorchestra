import { expect, it } from 'vitest'

import { Argument } from '../argument/index.js'
import { Rule } from '../rule/index.js'
import type { Validator } from '../shared.js'
import { Schema } from './index.js'
import { bindSchema } from './shared.js'

it('runs async Rules through validateAsync and refuses sync execution before invocation', async () => {
	let calls = 0
	const asyncRule = Rule.from({
		async: true,
		arguments: [Argument.string()],
		compile: (suffix: string) => async (value: unknown) => {
			calls += 1
			return { valid: true, value: await Promise.resolve(`${String(value)}${suffix}`) }
		},
	})
	const schema = bindSchema(
		Schema.from<string>('base', () => ({ valid: true, value: 'unused' })),
		{ asyncRule },
		{ type: 'text', arguments: [], descriptors: [] },
	).asyncRule('!')

	expect(schema.async).toBe(true)
	expect(() => {
		// @ts-expect-error Known async Schemas reject synchronous validation.
		schema.validate('value')
	}).toThrow(/asynchronous/i)
	expect(calls).toBe(0)
	expect(await schema.validateAsync('value')).toEqual({ valid: true, value: 'unused!' })
	expect(calls).toBe(1)
})

it('preserves transformed successful output values', () => {
	const submitted = { text: 'original' }
	const transformed = { text: 'transformed' }
	const schema = Schema.from<typeof submitted>('submitted', (_value) => ({
		valid: true,
		value: transformed,
	}))
	const result = schema.validate(submitted)

	expect(result).toEqual({ valid: true, value: transformed })
	if (result.valid) expect(result.value).toBe(transformed)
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
