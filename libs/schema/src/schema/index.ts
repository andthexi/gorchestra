import { check } from '../argument/shared.js'
import type {
	ExecutionResult,
	Metadata,
	SchemaDescription,
	SchemaValidation,
	ValidationExecution,
	ValidationResult,
	Validator,
} from '../shared.js'
import { validateSchemaAsync, validateSchemaSync } from './execution.js'
import { describeSchemaState, registerSchemaAccess, withSchemaMetadata } from './shared.js'
import type { SchemaState } from './state.js'
import type { AuthoredSchema } from './types.js'

export class Schema<Value, Rules = Record<never, never>, Async extends boolean = false> {
	declare readonly valueType: Value
	#state: SchemaState

	static {
		registerSchemaAccess({
			read: (schema) => (schema as Schema<unknown, unknown, boolean>).#state,
			write: (schema, state) => {
				;(schema as Schema<unknown, unknown, boolean>).#state = state
			},
		})
	}

	protected constructor(
		type: string,
		validator: Validator<Value, boolean, boolean>,
		ownAsync = false,
		childAsync = false,
	) {
		check(validator, (input) => typeof input === 'function', 'Schema validator must be a function')
		this.#state = {
			type,
			validator: validator,
			ownAsync,
			childAsync,
			async: ownAsync || childAsync,
			rules: {},
			applications: [],
			metadata: {},
		}
	}

	static from<Value, OwnAsync extends boolean = false, ChildAsync extends boolean = false>(
		type: string,
		validator: (
			value: unknown,
			execution: ValidationExecution<OwnAsync | ChildAsync>,
		) => ExecutionResult<ValidationResult<Value>, OwnAsync | ChildAsync>,
		...flags: [OwnAsync] extends [false]
			? [ownAsync?: false, childAsync?: ChildAsync]
			: [ownAsync: OwnAsync, childAsync?: ChildAsync]
	): Schema<Value, Record<never, never>, true extends OwnAsync ? OwnAsync : ChildAsync> {
		return new this<Value, Record<never, never>, true extends OwnAsync ? OwnAsync : ChildAsync>(
			type,
			validator,
			flags[0] === true,
			flags[1] === true,
		)
	}

	get async(): Async {
		return this.#state.async as Async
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
