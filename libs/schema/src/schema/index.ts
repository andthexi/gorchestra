import { check } from '../argument/shared.js'
import type { Metadata, SchemaDescription, SchemaValidation, ValidationError, Validator } from '../shared.js'
import { registerSchema } from './identity.js'
import { describeSchemaState, withSchemaMetadata } from './shared.js'
import { schemaState } from './state.js'
import type { SchemaState } from './state.js'
import type { AuthoredSchema } from './types.js'

class ErrorCollector {
	readonly errors: ValidationError[] = []
	readonly byPath = new Map<string, ValidationError>()

	addMessages(path: readonly (string | number)[], messages: readonly string[]): void {
		const key = JSON.stringify(path)
		let error = this.byPath.get(key)
		if (error === undefined) {
			error = { path: [...path], messages: [] }
			this.byPath.set(key, error)
			this.errors.push(error)
		}
		error.messages.push(...messages)
	}

	collect(errors: readonly ValidationError[]): void {
		for (const error of errors) this.addMessages(error.path, error.messages)
	}
}

function stateFor(schema: object): SchemaState {
	return check<SchemaState>(schemaState.get(schema), (input) => input !== undefined, 'Invalid Schema state')
}

export class Schema<Value, Rules = Record<never, never>> {
	declare readonly valueType: Value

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

if (import.meta.vitest) {
	const { it, expect } = import.meta.vitest
	const { Rule } = await import('../rule/index.js')
	const { bindSchema } = await import('./shared.js')

	it('preserves original value identity when a Schema validator returns a new payload', () => {
		const submitted = { text: 'original' }
		const schema = Schema.from<typeof submitted>((_value) => ({ valid: true, value: { text: 'transformed' } }))
		const result = schema.validate(submitted)

		expect(result).toEqual({ valid: true, value: submitted })
		if (result.valid) expect(result.value).toBe(submitted)
	})

	it('compiles each Rule once and runs every Rule while grouping messages by path', () => {
		let firstCompiles = 0
		let secondCompiles = 0
		const first = Rule.from({
			arguments: [],
			compile: () => {
				firstCompiles += 1
				return Schema.from<unknown>(() => ({
					valid: false,
					errors: [
						{ path: ['child'], messages: ['first', 'first'] },
						{ path: ['child', 0], messages: ['nested'] },
					],
				}))
			},
		})
		const second = Rule.from({
			arguments: [],
			compile: () => {
				secondCompiles += 1
				return Schema.from<unknown>(() => ({
					valid: false,
					errors: [
						{ path: ['child'], messages: ['second', 'second'] },
						{ path: ['child', 0], messages: ['nested second'] },
					],
				}))
			},
		})
		const bound = bindSchema(
			Schema.from<unknown>(() => ({ valid: true, value: 'accepted' })),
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
				Schema.from<unknown>(() => {
					validations += 1
					return { valid: true, value: undefined }
				}),
		})
		const rejecting = bindSchema(
			Schema.from<unknown>(() => ({ valid: false, errors: [{ path: ['child'], messages: ['invalid'] }] })),
			{ rule },
			{ type: 'value', arguments: [], descriptors: [] },
		).rule()
		expect(rejecting.validate('input')).toEqual({
			valid: false,
			errors: [{ path: ['child'], messages: ['invalid'] }],
		})
		expect(validations).toBe(0)

		const thrown = new Error('authored exception')
		const throws = Schema.from<unknown>(() => {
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
}
