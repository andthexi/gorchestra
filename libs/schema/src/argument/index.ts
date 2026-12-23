import type { Schema } from '../schema/index.js'
import type { ArgumentDescription, Metadata } from '../shared.js'
import { check, checkMetadata, checkedDescriptor, registerArgument } from './shared.js'

export class Argument<Value, Optional extends boolean = false> {
	declare readonly valueType: Value
	declare readonly optionalType: Optional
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

	static unknown(metadata: Metadata = {}): Argument<unknown> {
		return new Argument({ type: 'unknown', ...checkMetadata(metadata) })
	}

	static schema<Value = unknown>(metadata: Metadata = {}): Argument<Schema<Value, unknown>> {
		return new Argument({ type: 'schema', ...checkMetadata(metadata) })
	}

	static optional<Value>(
		argument: Argument<Value, boolean>,
		metadata: Metadata = {},
	): Argument<Value | undefined, true> {
		return new Argument({ type: 'optional', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static record<Value>(argument: Argument<Value, boolean>, metadata: Metadata = {}): Argument<Record<string, Value>> {
		return new Argument({ type: 'record', argument: checkedDescriptor(argument), ...checkMetadata(metadata) })
	}

	static list<Value>(argument: Argument<Value, false>, metadata: Metadata = {}): Argument<readonly Value[]> {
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

export type Arguments = readonly Argument<unknown, boolean>[]
export type InferArgumentsFromTuple<Args extends Arguments> = Args extends readonly []
	? []
	: Args extends readonly [infer Head extends Argument<unknown, boolean>, ...infer Tail extends Arguments]
		? Head extends Argument<infer Value, infer Optional>
			? true extends Optional
				? [Value?, ...InferArgumentsFromTuple<Tail>]
				: [Value, ...InferArgumentsFromTuple<Tail>]
			: never
		: Args[number] extends Argument<infer Value, boolean>
			? Value[]
			: never
export type InferArguments<Args extends Arguments> =
	InferArgumentsFromTuple<Args> extends infer Values extends readonly unknown[] ? [...Values] : never
