import { check } from '../argument/shared.js'
import type { Metadata, SchemaDescription, SchemaValidation, ValidationError, Validator } from '../shared.js'
import { compareSchemas } from './comparison.js'
import { registerSchema } from './identity.js'
import { describeSchemaState, withSchemaMetadata } from './shared.js'
import { schemaState } from './state.js'
import type { SchemaState } from './state.js'
import type { AuthoredSchema } from './types.js'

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

export class Schema<Value, Rules = Record<never, never>> {
	declare readonly valueType: Value
	guarantee(provided: Schema<unknown, unknown>): boolean {
		return compareSchemas(this, provided)
	}

	protected constructor(validator: Validator<Value>) {
		check(validator, (input) => typeof input === 'function', 'Schema validator must be a function')
		registerSchema(this)
		schemaState.set(this, { validator, rules: {}, applications: [], metadata: {} })
	}

	static from<Value>(validator: Validator<Value>): Schema<Value> {
		return new Schema<Value>(validator)
	}

	validate: (value: unknown) => SchemaValidation<Value> = (value) => {
		const state = stateFor(this)
		const collector = new ErrorCollector()
		const baseResult = state.validator(value)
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
			const ruleResult = application.schema.validate(value)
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

	metadata(metadata: Metadata): AuthoredSchema<Value, Rules> {
		return withSchemaMetadata(this, metadata)
	}

	describe(): SchemaDescription {
		return describeSchemaState(this)
	}
}
