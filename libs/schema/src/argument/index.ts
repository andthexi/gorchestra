import type { Schema } from '../schema/index.js'
import type { ArgumentDescription, Metadata } from '../shared.js'
import { check } from './shared.js'

export class Argument<Value> {
	declare readonly valueType: Value
	readonly #description: ArgumentDescription
	protected constructor(description: ArgumentDescription) {
		this.#description = description
	}

	static string(metadata: Metadata = {}): Argument<string> {
		return new Argument({ type: 'string', ...metadata })
	}

	static number(metadata: Metadata = {}): Argument<number> {
		return new Argument({ type: 'number', ...metadata })
	}

	static boolean(metadata: Metadata = {}): Argument<boolean> {
		return new Argument({ type: 'boolean', ...metadata })
	}

	static schema<Value = unknown, Async extends boolean = false>(
		metadata: Metadata = {},
	): Argument<Schema<Value, unknown, Async>> {
		return new Argument({ type: 'schema', ...metadata })
	}

	static optional<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Value | undefined> {
		return new Argument({ type: 'optional', argument: argument.describe(), ...metadata })
	}

	static record<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument({ type: 'record', argument: argument.describe(), ...metadata })
	}

	static list<Value>(
		argument: Argument<Value> & (undefined extends Value ? never : unknown),
		metadata: Metadata = {},
	): Argument<readonly Value[]> {
		const descriptor = argument.describe()
		check(
			descriptor,
			(input) => (input as ArgumentDescription).type !== 'optional',
			'List elements cannot be optional',
		)
		return new Argument({ type: 'list', argument: descriptor, ...metadata })
	}

	describe(): ArgumentDescription {
		return this.#description
	}
}

export type Arguments = readonly Argument<unknown>[]
export type InferArgumentsFromTuple<Args extends Arguments> = Args extends readonly []
	? []
	: Args extends readonly [infer Head extends Argument<unknown>, ...infer Tail extends Arguments]
		? Head extends Argument<infer Value>
			? undefined extends Value
				? [Value?, ...InferArgumentsFromTuple<Tail>]
				: [Value, ...InferArgumentsFromTuple<Tail>]
			: never
		: Args[number] extends Argument<infer Value>
			? Value[]
			: never
export type InferArguments<Args extends Arguments> =
	InferArgumentsFromTuple<Args> extends infer Values extends readonly unknown[] ? [...Values] : never
