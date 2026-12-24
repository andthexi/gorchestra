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
import type { SchemaWithRules } from './types.js'

declare const schemaRulesType: unique symbol

export type CompiledSchema<Instance extends Schema<unknown, unknown, boolean>> =
	Instance extends Schema<unknown, infer Rules, infer Async> ? SchemaWithRules<Instance, Rules, Async> : never

export class Schema<Value, Rules = unknown, Async extends boolean = false> {
	declare readonly valueType: Value
	declare readonly [schemaRulesType]: Rules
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

	static from<
		Value,
		OwnAsync extends boolean = false,
		ChildAsync extends boolean = false,
		Rules = Record<never, never>,
	>(
		type: string,
		validator: (
			value: unknown,
			execution: ValidationExecution<OwnAsync | ChildAsync>,
		) => ExecutionResult<ValidationResult<Value>, OwnAsync | ChildAsync>,
		...flags: [OwnAsync] extends [false]
			? [ownAsync?: false, childAsync?: ChildAsync]
			: [ownAsync: OwnAsync, childAsync?: ChildAsync]
	): Schema<Value, Rules, true extends OwnAsync ? OwnAsync : ChildAsync> {
		return new this<Value, Rules, true extends OwnAsync ? OwnAsync : ChildAsync>(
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

	metadata<CurrentRules>(
		this: Schema<Value, CurrentRules, Async>,
		metadata: Metadata,
	): CompiledSchema<Schema<Value, CurrentRules, Async>> {
		return withSchemaMetadata(this, metadata)
	}

	describe(): SchemaDescription {
		return describeSchemaState(this)
	}
}
