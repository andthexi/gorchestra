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
