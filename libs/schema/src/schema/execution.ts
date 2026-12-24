import { v } from 'valleyed'

import type {
	ExecutionResult,
	SchemaValidation,
	ValidationError,
	ValidationExecution,
	ValidationResult,
} from '../shared.js'
import type { Schema } from './index.js'
import { readSchemaState } from './shared.js'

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

const validationResultPipe = v
	.any<unknown>()
	.pipe(
		v.custom(
			(value) =>
				typeof value === 'object' &&
				value !== null &&
				((value as { valid?: unknown }).valid === true || (value as { valid?: unknown }).valid === false),
			'Invalid ValidationResult discriminant',
		),
	)
	.pipe(
		v.discriminate((result: Record<string, unknown>) => (result.valid === true ? 'true' : 'false'), {
			true: v.object({ valid: v.eq(true), value: v.any<unknown>() }),
			false: v.object({
				valid: v.eq(false),
				errors: v.array(
					v.object({ path: v.array(v.or([v.string(), v.number()])), messages: v.array(v.string()) }),
				),
			}),
		}),
	)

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
	if (!v.validate(validationResultPipe, value).valid) throw new Error(`${label} validator returned an invalid result`)
}

class SchemaExecution<Async extends boolean> implements ValidationExecution<Async> {
	readonly #async: Async

	constructor(async: Async) {
		this.#async = async
	}

	get async(): Async {
		return this.#async
	}

	run<Value, Rules, ChildAsync extends boolean>(
		schema: Schema<Value, Rules, ChildAsync>,
		value: unknown,
	): ExecutionResult<ValidationResult<Value>, Async | ChildAsync> {
		if (this.#async)
			return validateSchemaAsync(schema, value) as unknown as ExecutionResult<
				ValidationResult<Value>,
				Async | ChildAsync
			>
		return validateSchemaSync(schema, value)
	}

	collect<Value, ChildAsync extends boolean>(
		values: readonly unknown[],
		validate: (value: unknown, index: number) => ExecutionResult<ValidationResult<Value>, ChildAsync>,
		path: (index: number, error: ValidationError) => (string | number)[],
	): ExecutionResult<{ errors: ValidationError[]; values: Value[] }, Async | ChildAsync> {
		if (this.#async) {
			return (async () => {
				const errors: ValidationError[] = []
				const outputs: Value[] = []
				for (const [index, value] of values.entries()) {
					const result = await Promise.resolve(validate(value, index))
					assertResult(result, 'Child')
					if (!result.valid)
						errors.push(...result.errors.map((error) => ({ ...error, path: path(index, error) })))
					else outputs[index] = result.value
				}
				return { errors, values: outputs }
			})() as unknown as ExecutionResult<{ errors: ValidationError[]; values: Value[] }, Async | ChildAsync>
		}
		const errors: ValidationError[] = []
		const outputs: Value[] = []
		for (const [index, value] of values.entries()) {
			const result = validate(value, index)
			if (isPromiseLike(result)) {
				discardUnexpectedThenable(result)
				throw new Error('Synchronous Schema execution received an asynchronous child result')
			}
			assertResult(result, 'Child')
			if (!result.valid) errors.push(...result.errors.map((error) => ({ ...error, path: path(index, error) })))
			else outputs[index] = result.value
		}
		return { errors, values: outputs }
	}

	map<Value, Next, Mode extends boolean>(
		result: ExecutionResult<Value, Mode>,
		map: (value: Value) => Next,
	): ExecutionResult<Next, Mode> {
		if (isPromiseLike(result))
			return Promise.resolve(result).then((value) => map(value as Value)) as ExecutionResult<Next, Mode>
		return map(result as Value)
	}
}

export function validateSchemaSync<Value, Rules, Async extends boolean>(
	schema: Schema<Value, Rules, Async>,
	value: unknown,
): SchemaValidation<Value> {
	const state = readSchemaState(schema)
	if (state.async) throw new Error('Cannot synchronously validate an asynchronous Schema')
	const baseResult: unknown = state.validator(value, new SchemaExecution(false))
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
	let currentValue = baseResult.value as Value
	for (const application of state.applications) {
		const ruleResult = validateSchemaSync(application.schema, currentValue)
		switch (ruleResult.valid) {
			case false:
				collector.collect(ruleResult.errors)
				break
			case true:
				currentValue = ruleResult.value as Value
				break
			default:
				throw new Error('Invalid Rule validator result')
		}
	}
	return collector.errors.length === 0
		? { valid: true, value: currentValue }
		: { valid: false, errors: collector.errors }
}

export async function validateSchemaAsync<Value, Rules, Async extends boolean>(
	schema: Schema<Value, Rules, Async>,
	value: unknown,
): Promise<SchemaValidation<Value>> {
	const state = readSchemaState(schema)
	if (!state.async) return validateSchemaSync(schema, value)
	const executionMode = state.ownAsync || state.childAsync
	const returned: unknown = state.validator(value, new SchemaExecution(executionMode))
	if (!executionMode && isPromiseLike(returned)) {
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
	let currentValue = baseResult.value as Value
	for (const application of state.applications) {
		const ruleResult = await validateSchemaAsync(application.schema, currentValue)
		switch (ruleResult.valid) {
			case false:
				collector.collect(ruleResult.errors)
				break
			case true:
				currentValue = ruleResult.value as Value
				break
			default:
				throw new Error('Invalid Rule validator result')
		}
	}
	return collector.errors.length === 0
		? { valid: true, value: currentValue }
		: { valid: false, errors: collector.errors }
}
