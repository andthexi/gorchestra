import { check } from '../argument/shared.js'
import type { Metadata, SchemaDescription, SchemaValidation, ValidationExecution, Validator } from '../shared.js'
import { validateSchemaAsync, validateSchemaSync } from './execution.js'
import { registerSchema } from './identity.js'
import { describeSchemaState, withSchemaMetadata } from './shared.js'
import { schemaState } from './state.js'
import type { AuthoredSchema } from './types.js'

export class Schema<Value, Rules = Record<never, never>, Async extends boolean = false> {
	declare readonly valueType: Value

	protected constructor(
		validator: (value: unknown, execution?: ValidationExecution<boolean>) => unknown,
		ownAsync = false,
		childAsync = false,
	) {
		check(validator, (input) => typeof input === 'function', 'Schema validator must be a function')
		registerSchema(this)
		schemaState.set(this, {
			validator,
			ownAsync,
			childAsync,
			async: ownAsync || childAsync,
			rules: {},
			applications: [],
			metadata: {},
		})
	}

	static from<Value, Async extends boolean = false>(
		validator: Validator<Value, Async>,
		...flags: [Async] extends [false] ? [async?: false, childAsync?: false] : [async: Async, childAsync?: boolean]
	): Schema<Value, Record<never, never>, Async> {
		return new Schema<Value, Record<never, never>, Async>(
			validator as (value: unknown, execution?: ValidationExecution<boolean>) => unknown,
			flags[0] === true,
			flags[1] === true,
		)
	}

	get async(): Async {
		const state = schemaState.get(this)
		if (state === undefined) throw new Error('Invalid Schema state')
		return state.async as Async
	}

	validate: [Async] extends [false] ? (value: unknown) => SchemaValidation<Value> : never = ((value: unknown) =>
		validateSchemaSync(this, value)) as [Async] extends [false]
		? (value: unknown) => SchemaValidation<Value>
		: never

	validateAsync(value: unknown): Promise<SchemaValidation<Value>> {
		return validateSchemaAsync(this, value)
	}

	metadata(metadata: Metadata): AuthoredSchema<Value, Rules, Async> {
		return withSchemaMetadata(this as Schema<Value, Rules, boolean>, metadata) as AuthoredSchema<
			Value,
			Rules,
			Async
		>
	}

	describe(): SchemaDescription {
		return describeSchemaState(this)
	}
}
