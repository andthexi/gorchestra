import type { Schema } from '../schema/index.js'
import type { ArgumentDescription, Metadata } from '../shared.js'
import { check, checkMetadata, checkedDescriptor, registerArgument } from './shared.js'

export class Argument<Value> {
	declare readonly valueType: Value
	readonly #description: ArgumentDescription
	protected constructor(description: ArgumentDescription) {
		this.#description = description
		registerArgument(this)
	}

	static string(metadata: Metadata = {}): Argument<string> {
		return new Argument({ type: 'string', ...checkMetadata(metadata) })
	}

	static number(metadata: Metadata = {}): Argument<number> {
		return new Argument({ type: 'number', ...checkMetadata(metadata) })
	}

	static boolean(metadata: Metadata = {}): Argument<boolean> {
		return new Argument({ type: 'boolean', ...checkMetadata(metadata) })
	}

	static schema<Value = unknown>(metadata: Metadata = {}): Argument<Schema<Value, unknown>> {
		return new Argument({ type: 'schema', ...checkMetadata(metadata) })
	}

	static optional<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Value | undefined> {
		return new Argument({ type: 'optional', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static record<Value>(argument: Argument<Value>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument({ type: 'record', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static list<Value>(
		argument: Argument<Value> & (undefined extends Value ? never : unknown),
		metadata: Metadata = {},
	): Argument<readonly Value[]> {
		const descriptor = checkedDescriptor(argument)
		check(
			descriptor,
			(input) => (input as ArgumentDescription).type !== 'optional',
			'List elements cannot be optional',
		)
		return new Argument({ type: 'list', argument: descriptor, ...checkMetadata(metadata) })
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
