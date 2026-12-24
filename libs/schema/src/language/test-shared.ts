import { Argument } from '../argument/index.js'
import { Rule } from '../rule/index.js'
import type { Schema } from '../schema/index.js'
import type { CompiledSchema } from '../schema/types.js'
import type { ValidationError, ValidationResult, Validator } from '../shared.js'
import { Type } from '../type/index.js'
import { Language } from './index.js'

export function invoke(value: unknown, receiver: unknown, args: unknown[]): void {
	Reflect.apply(value as (...arguments_: unknown[]) => unknown, receiver, args)
}

export function valid<Value>(value: Value): ValidationResult<Value> {
	return { valid: true, value }
}

export function invalid(...messages: string[]): ValidationResult<never> {
	return { valid: false, errors: [{ path: [], messages }] }
}

export function atPath(errors: readonly ValidationError[], ...prefix: (string | number)[]): ValidationError[] {
	return errors.map((error) => ({ path: [...prefix, ...error.path], messages: [...error.messages] }))
}

export function mergeErrors(...groups: readonly ValidationError[][]): ValidationError[] {
	const merged = new Map<string, ValidationError>()
	for (const error of groups.flat()) {
		const key = JSON.stringify(error.path)
		const current = merged.get(key)
		if (current === undefined) merged.set(key, { path: [...error.path], messages: [...error.messages] })
		else current.messages.push(...error.messages)
	}
	return [...merged.values()]
}

export { Type }

export const minimumLength = Rule.from({
	arguments: [Argument.number(), Argument.optional(Argument.string())],
	compile:
		(minimum: number, message?: string): Validator<unknown> =>
		(value) => {
			const size = typeof value === 'string' || Array.isArray(value) ? value.length : -1
			return size >= (minimum ?? 0) ? valid(value) : invalid(message ?? 'Too short')
		},
})

export const textType = Type.from<
	() => CompiledSchema<Schema<string, { min: typeof minimumLength }>>,
	{ min: typeof minimumLength }
>({
	rules: { min: minimumLength },
	compile: (): Validator<string> => (value) => (typeof value === 'string' ? valid(value) : invalid('Expected text')),
})

export const language = Language.from({ types: { text: textType }, codecs: {} })
export const types = language.compile()
