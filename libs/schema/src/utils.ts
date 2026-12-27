import type { Pipe, PipeFn } from 'valleyed'
import { PipeError, v } from 'valleyed'

import { ValidationError } from './validators.js'

export type Metadata = { label?: string; description?: string }

export const assertPipe = <I, O>(pipe: Pipe<I, O>, value: unknown): O => {
	const result = v.validate(pipe, value)
	switch (result.valid) {
		case true:
			return result.value
		case false: {
			const messages = new Map<string, string[]>()
			for (const error of result.error.messages) {
				const path = error.path ?? ''
				if (!messages.has(path)) messages.set(path, [])
				messages.get(path)!.push(error.message)
			}
			throw new ValidationError(
				Array.from(messages, ([path, messages]) => ({
					path: path ? path.split('.') : [],
					messages,
				})),
			)
		}
		default:
			throw new Error('Invalid pipe validation result')
	}
}

const validationErrorToPipeError = (error: ValidationError, value: unknown) =>
	new PipeError(
		error.errors.flatMap(({ path, messages }) =>
			messages.map((message) => ({
				...(path.length ? { path: path.join('.') } : {}),
				message,
				value,
			})),
		),
	)

export const catchValidationError = <I, O>(pipeFn: PipeFn<I, O>) =>
	v.define((value) => {
		try {
			const result = pipeFn(value as I)
			if (result instanceof ValidationError) return validationErrorToPipeError(result, value)
			return result
		} catch (error) {
			if (!(error instanceof ValidationError)) throw error
			return validationErrorToPipeError(error, value)
		}
	})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('returns the authoritative successful pipe output', () => {
		const value = { text: 'raw' }
		expect(assertPipe(v.any<typeof value>(), value)).toBe(value)
		expect(
			assertPipe(
				catchValidationError<number, string>((value) => String(value)),
				42,
			),
		).toBe('42')
	})

	it('converts native diagnostics into grouped Schema errors with string paths', () => {
		let thrown: unknown
		try {
			assertPipe(v.array(v.string()), [42])
		} catch (error) {
			thrown = error
		}
		expect(thrown).toBeInstanceOf(ValidationError)
		if (!(thrown instanceof ValidationError)) throw new Error('Expected a Schema error')
		expect(thrown.errors[0]?.path).toEqual(['0'])
		expect(thrown.errors[0]?.messages).not.toHaveLength(0)
	})

	it('bridges thrown and returned Schema errors without losing paths or messages', () => {
		const failure = new ValidationError([{ path: ['field', 0], messages: ['first', 'second'] }])
		for (const map of [
			() => failure,
			() => {
				throw failure
			},
		]) {
			let thrown: unknown
			try {
				assertPipe(catchValidationError(map), 'input')
			} catch (error) {
				thrown = error
			}
			expect(thrown).toBeInstanceOf(ValidationError)
			if (!(thrown instanceof ValidationError)) throw new Error('Expected a bridged Schema error')
			expect(thrown.errors).toEqual([{ path: ['field', '0'], messages: ['first', 'second'] }])
		}
	})
}
