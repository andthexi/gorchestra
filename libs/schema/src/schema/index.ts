import type { Metadata, SchemaDescription, SchemaValidation, ValidationError, Validator } from '../shared.js'
import { registerSchemaAccess, describeSchemaState, withSchemaMetadata } from './shared.js'
import type { SchemaState } from './state.js'
import type { SchemaWithRules } from './types.js'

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

export class Schema<Value, Rules = Record<never, never>> {
	declare readonly valueType: Value
	#type: string
	#validator: Validator<Value>
	#rules: SchemaState['rules'] = {}
	#applications: SchemaState['applications'] = []
	#metadata: Metadata = {}
	#binding: SchemaState['binding']
	#compiledArguments: SchemaState['compiledArguments']

	static {
		registerSchemaAccess({
			read: (schema) => {
				const instance = schema as Schema<unknown, unknown>
				return {
					type: instance.#type,
					validator: instance.#validator,
					rules: instance.#rules,
					applications: instance.#applications,
					metadata: instance.#metadata,
					...(instance.#binding === undefined ? {} : { binding: instance.#binding }),
					...(instance.#compiledArguments === undefined
						? {}
						: { compiledArguments: instance.#compiledArguments }),
				}
			},
			write: (schema, state) => {
				const instance = schema as Schema<unknown, unknown>
				instance.#type = state.type
				instance.#validator = state.validator
				instance.#rules = state.rules
				instance.#applications = state.applications
				instance.#metadata = state.metadata
				instance.#binding = state.binding
				instance.#compiledArguments = state.compiledArguments
			},
		})
	}

	protected constructor(type: string, validator: Validator<Value>) {
		this.#type = type
		this.#validator = validator
	}

	static from<Value>(type: string, validator: Validator<Value>): Schema<Value> {
		return new Schema<Value>(type, validator)
	}

	validate: (value: unknown) => SchemaValidation<Value> = (value) => {
		const collector = new ErrorCollector()
		const baseResult = this.#validator(value)
		switch (baseResult.valid) {
			case false:
				collector.collect(baseResult.errors)
				return { valid: false, errors: collector.errors }
			case true:
				break
			default:
				throw new Error('Invalid Schema validator result')
		}
		let currentValue = baseResult.value
		for (const application of this.#applications) {
			const ruleResult = application.schema.validate(currentValue)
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

	metadata(metadata: Metadata): SchemaWithRules<Schema<Value, Rules>, Rules> {
		return withSchemaMetadata(this, metadata)
	}

	describe(): SchemaDescription {
		return describeSchemaState(this)
	}
}
