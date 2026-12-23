import { check } from '../argument/shared.js'
import type {
	ExecutionResult,
	SchemaValidation,
	ValidationError,
	ValidationExecution,
	ValidationResult,
} from '../shared.js'
import type { Schema } from './index.js'
import { schemaState } from './state.js'
import type { SchemaState } from './state.js'

class ErrorCollector {
	readonly errors: ValidationError[] = []
	readonly #byPath = new Map<string, ValidationError>()

	#addMessages(path: readonly (string | number)[], messages: readonly string[]): void {
		const key = JSON.stringify(path)
		let error = this.#byPath.get(key)
		if (error === undefined) {
			error = { path: [...path], messages: [] }
			this.#byPath.set(key, error)
			this.errors.push(error)
		}
		error.messages.push(...messages)
	}

	collect(errors: readonly ValidationError[]): void {
		for (const error of errors) this.#addMessages(error.path, error.messages)
	}
}

function stateFor(schema: object): SchemaState {
	return check<SchemaState>(schemaState.get(schema), (input) => input !== undefined, 'Invalid Schema state')
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
	return (
		value !== null &&
		(typeof value === 'object' || typeof value === 'function') &&
		typeof (value as { then?: unknown }).then === 'function'
	)
}

function discardUnexpectedThenable(value: PromiseLike<unknown>): void {
	void Promise.resolve(value).catch(() => undefined)
}

function assertResult(value: unknown, label: string): asserts value is ValidationResult<unknown> {
	check(
		value,
		(input) =>
			typeof input === 'object' &&
			input !== null &&
			((input as { valid?: unknown }).valid === true || (input as { valid?: unknown }).valid === false),
		`${label} validator returned an invalid result`,
	)
}

function createExecution<Async extends boolean>(async: Async): ValidationExecution<Async> {
	const execution: ValidationExecution<boolean> = {
		async,
		run<Value, Rules, ChildAsync extends boolean>(schema: Schema<Value, Rules, ChildAsync>, value: unknown) {
			return async ? validateSchemaAsync(schema, value) : validateSchemaSync(schema, value)
		},
		collect<Value, ChildAsync extends boolean>(
			values: readonly unknown[],
			validate: (value: unknown, index: number) => ExecutionResult<ValidationResult<Value>, ChildAsync>,
			path: (index: number, error: ValidationError) => (string | number)[],
		) {
			if (async) {
				return (async () => {
					const errors: ValidationError[] = []
					for (const [index, value] of values.entries()) {
						const result = await Promise.resolve(validate(value, index))
						assertResult(result, 'Child')
						if (!result.valid)
							errors.push(...result.errors.map((error) => ({ ...error, path: path(index, error) })))
					}
					return errors
				})()
			}
			const errors: ValidationError[] = []
			for (const [index, value] of values.entries()) {
				const result = validate(value, index)
				if (isPromiseLike(result)) {
					discardUnexpectedThenable(result)
					throw new Error('Synchronous Schema execution received an asynchronous child result')
				}
				assertResult(result, 'Child')
				if (!result.valid)
					errors.push(...result.errors.map((error) => ({ ...error, path: path(index, error) })))
			}
			return errors
		},
		map<Value, Next, Mode extends boolean>(
			result: ExecutionResult<Value, Mode>,
			map: (value: Value) => Next,
		): ExecutionResult<Next, Mode> {
			if (isPromiseLike(result))
				return Promise.resolve(result).then((value) => map(value as Value)) as ExecutionResult<Next, Mode>
			return map(result as Value)
		},
	}
	return execution as ValidationExecution<Async>
}

export function validateSchemaSync<Value, Rules, Async extends boolean>(
	schema: Schema<Value, Rules, Async>,
	value: unknown,
): SchemaValidation<Value> {
	const state = stateFor(schema)
	if (state.async) throw new Error('Cannot synchronously validate an asynchronous Schema')
	const baseResult: unknown = state.validator(value, createExecution(false))
	if (isPromiseLike(baseResult)) {
		discardUnexpectedThenable(baseResult)
		throw new Error('Synchronous Schema validator returned a thenable')
	}
	assertResult(baseResult, 'Schema')
	const collector = new ErrorCollector()
	switch (baseResult.valid) {
		case false:
			collector.collect(baseResult.errors)
			return { valid: false, errors: collector.errors }
		case true:
			break
		default:
			throw new Error('Invalid Schema validator result')
	}
	for (const application of state.applications) {
		const ruleResult = validateSchemaSync(application.schema, value)
		switch (ruleResult.valid) {
			case false:
				collector.collect(ruleResult.errors)
				break
			case true:
				break
			default:
				throw new Error('Invalid Rule validator result')
		}
	}
	return collector.errors.length === 0
		? { valid: true, value: value as Value }
		: { valid: false, errors: collector.errors }
}

export async function validateSchemaAsync<Value, Rules, Async extends boolean>(
	schema: Schema<Value, Rules, Async>,
	value: unknown,
): Promise<SchemaValidation<Value>> {
	const state = stateFor(schema)
	if (!state.async) return validateSchemaSync(schema, value)
	const returned: unknown = state.validator(value, createExecution(state.ownAsync || state.childAsync))
	if (!state.ownAsync && !state.childAsync && isPromiseLike(returned)) {
		discardUnexpectedThenable(returned)
		throw new Error('Synchronous Schema validator returned a thenable')
	}
	const baseResult: unknown = await Promise.resolve(returned)
	assertResult(baseResult, 'Schema')
	const collector = new ErrorCollector()
	switch (baseResult.valid) {
		case false:
			collector.collect(baseResult.errors)
			return { valid: false, errors: collector.errors }
		case true:
			break
		default:
			throw new Error('Invalid Schema validator result')
	}
	for (const application of state.applications) {
		const ruleResult = await validateSchemaAsync(application.schema, value)
		switch (ruleResult.valid) {
			case false:
				collector.collect(ruleResult.errors)
				break
			case true:
				break
			default:
				throw new Error('Invalid Rule validator result')
		}
	}
	return collector.errors.length === 0
		? { valid: true, value: value as Value }
		: { valid: false, errors: collector.errors }
}
