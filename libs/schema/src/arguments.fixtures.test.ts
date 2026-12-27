import { v } from 'valleyed'

import { Argument } from './arguments.js'
import { ArgumentValue } from './argumentValues.js'
import type { Acceptance } from './guarantees.js'
import type { Schema, SchemaDescription } from './schemas.js'
import { assertPipe } from './utils.js'
import type { Metadata } from './utils.js'

export class MaybeString extends Argument<string | undefined, string | undefined, true> {
	constructor(metadata: Metadata = {}) {
		super({
			type: 'string',
			optional: true,
			metadata,
			kind: { type: 'primitive' },
			bind: (value) => new ArgumentValue(value, (bound) => assertPipe(v.optional(v.string()), bound)),
			restore: (value) => assertPipe(v.optional(v.string()), value),
		})
	}
}

export class MaybeSchema<
	Value = string,
	Async extends boolean = false,
	Optional extends boolean = true,
> extends Argument<Schema<Value, Record<never, never>, Async> | undefined, SchemaDescription | undefined, Optional> {
	constructor(optional: Optional, metadata: Metadata = {}) {
		super({
			type: 'schema',
			optional,
			metadata,
			kind: { type: 'primitive' },
			bind: (value) => new ArgumentValue(value, (bound) => (bound === undefined ? undefined : bound.describe())),
			restore: (value, language) =>
				value === undefined
					? undefined
					: (language.restore(value) as Schema<Value, Record<never, never>, Async, Acceptance<unknown>>),
		})
	}
}

export class MaybeList<Value, Description, Optional extends boolean = false> extends Argument<
	readonly Value[] | undefined,
	readonly Description[] | undefined,
	true
> {
	constructor(argument: Argument<Value, Description, Optional>, metadata: Metadata = {}) {
		super({
			type: 'list',
			optional: true,
			metadata,
			kind: { type: 'composite', argument },
			bind: (value) =>
				new ArgumentValue<readonly Value[] | undefined, readonly Description[] | undefined>(value, (bound) =>
					assertPipe(
						v.optional(v.array(v.any<Value>().pipe((item) => argument.value(item).describe()))),
						bound,
					),
				),
			restore: (value, language) =>
				assertPipe(
					v.optional(v.array(v.any<Description>().pipe((item) => argument.restore(item, language)))),
					value,
				),
		})
	}
}
