import { Argument, type ArgumentDescription } from './arguments.js'
import type { ArgumentValue } from './argumentValues.js'
import { type Schema } from './schemas.js'
import { type Metadata } from './utils.js'
import { ValidationContext, Validator, type ValidatorFn } from './validators.js'

export type RuleDescription = Metadata & { arguments?: ArgumentDescription[] }
export type RuleDefinition<Value, Args extends unknown[], Async extends boolean> = Metadata & {
	compile: (...args: Args) => ValidatorFn<Value, Async>
	arguments: { [Index in keyof Args]-?: Argument<Args[Index]> }
	async: Async
}

export class Rule<Value, Args extends unknown[], Async extends boolean> extends Validator<Value, Args, Async> {
	readonly #arguments: readonly Argument<unknown>[]
	readonly #metadata: Metadata

	constructor({ compile, arguments: arguments_, async, ...metadata }: RuleDefinition<Value, Args, Async>) {
		const args = [...arguments_]
		let optional = false
		for (const argument of args) {
			const isOptional = argument.describe().type === 'optional'
			if (optional && !isOptional) throw new Error('Required Rule arguments cannot follow optional arguments')
			optional ||= isOptional
		}
		super(compile, async)
		this.#arguments = args
		this.#metadata = { ...metadata }
	}

	protected get argumentDefinitions(): readonly Argument<unknown>[] {
		return [...this.#arguments]
	}

	bindArguments(...args: Args): ArgumentValue<unknown>[] {
		return args.map((value, index) => this.#arguments[index]!.value(value))
	}

	metadata(metadata: Metadata): Rule<Value, Args, Async> {
		return new Rule<Value, Args, Async>({
			...this.#metadata,
			...metadata,
			compile: this.compile.bind(this),
			arguments: this.#arguments as RuleDefinition<Value, Args, Async>['arguments'],
			async: this.async,
		})
	}

	describe(): RuleDescription {
		const args = this.#arguments.map((argument) => argument.describe())
		return { ...this.#metadata, ...(args.length === 0 ? {} : { arguments: args }) }
	}
}

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('describes the reusable definition and inherits typed argument compilation', () => {
		const rule = new Rule<string, [minimum: number, message?: string], false>({
			label: 'Minimum length',
			description: 'Requires enough characters',
			arguments: [Argument.number({ label: 'Minimum' }), Argument.optional(Argument.string())],
			async: false,
			compile: (minimum, message) => (value, ctx) =>
				typeof value === 'string' && value.length >= minimum
					? ctx.valid(value)
					: ctx.invalid([{ path: [], messages: [message ?? 'Too short'] }]),
		})
		const expected = {
			label: 'Minimum length',
			description: 'Requires enough characters',
			arguments: [
				{ type: 'number', label: 'Minimum' },
				{ type: 'optional', argument: { type: 'string' } },
			],
		}
		const ctx = new ValidationContext(false)

		expect(rule).toBeInstanceOf(Validator)
		expect(rule.async).toBe(false)
		expect(rule.describe()).toEqual(expected)
		expect(rule.compile(2)('text', ctx)).toEqual({ valid: true, value: 'text' })
		expect(rule.compile(2)('x', ctx)).toEqual({ valid: false, errors: [{ path: [], messages: ['Too short'] }] })
		expect(rule.compile(3, 'Custom')('x', ctx)).toEqual({
			valid: false,
			errors: [{ path: [], messages: ['Custom'] }],
		})
		expect(rule.describe()).toEqual(expected)
	})

	it('copies metadata without losing the compiler, descriptors, or existing metadata', () => {
		let compilations = 0
		const original = new Rule<string, [minimum: number, message?: string], false>({
			label: 'Original',
			description: 'Original description',
			arguments: [Argument.number(), Argument.optional(Argument.string())],
			async: false,
			compile: (minimum, message) => {
				compilations += 1
				return (value, ctx) =>
					typeof value === 'string' && value.length >= minimum
						? ctx.valid(value)
						: ctx.invalid([{ path: [], messages: [message ?? 'Too short'] }])
			},
		})
		const copy = original.metadata({ description: 'Updated' }).metadata({ label: 'Copy' })
		const ctx = new ValidationContext(false)

		expect(copy).not.toBe(original)
		expect(compilations).toBe(0)
		expect(copy.compile(2)('text', ctx)).toEqual({ valid: true, value: 'text' })
		expect(copy.compile(2, 'Custom')('x', ctx)).toEqual({
			valid: false,
			errors: [{ path: [], messages: ['Custom'] }],
		})
		expect(compilations).toBe(2)
		expect(copy.async).toBe(false)
		expect(copy.describe()).toEqual({ ...original.describe(), label: 'Copy', description: 'Updated' })
		expect(original.describe().label).toBe('Original')
		expect(original.describe().description).toBe('Original description')
	})

	it('preserves async compilation and inherited metadata on a metadata copy', async () => {
		const original = new Rule<string, [prefix: string], true>({
			label: 'Async',
			arguments: [Argument.string()],
			async: true,
			compile: (prefix) => async (value, ctx) => ctx.valid(prefix + String(await Promise.resolve(value))),
		})
		const copy = original.metadata({ description: 'Updated' })

		expect(copy.async).toBe(true)
		expect(copy.describe()).toEqual({ ...original.describe(), description: 'Updated' })
		expect(await copy.compile('prefix:')(37, new ValidationContext(true))).toEqual({
			valid: true,
			value: 'prefix:37',
		})
	})

	it('supports zero-argument definitions without adding an empty descriptor list', () => {
		const rule = new Rule<string, [], false>({
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		})

		expect(rule.describe()).toEqual({})
		expect(rule.compile()(37, new ValidationContext(false))).toEqual({ valid: true, value: '37' })
	})

	it('inherits declared async capability and preserves asynchronous outputs', async () => {
		const rule = new Rule<string, [], true>({
			label: 'Async',
			arguments: [],
			async: true,
			compile: () => async (value, ctx) => ctx.valid(String(await Promise.resolve(value))),
		})

		expect(rule.async).toBe(true)
		expect(rule.describe()).toEqual({ label: 'Async' })
		expect(await rule.compile()(37, new ValidationContext(true))).toEqual({ valid: true, value: '37' })
	})

	it('snapshots definition metadata, descriptors, and the compiler', () => {
		const arguments_: [Argument<number>] = [Argument.number({ label: 'Original' })]
		const definition = {
			label: 'Before',
			arguments: arguments_,
			async: false as const,
			compile:
				(minimum: number): ValidatorFn<string, false> =>
				(value, ctx) =>
					ctx.valid(`${minimum}:${String(value)}`),
		}
		const rule = new Rule<string, [minimum: number], false>(definition)
		definition.label = 'After'
		definition.compile = () => (value, ctx) => ctx.valid(String(value))
		arguments_[0] = Argument.number({ label: 'Changed' })

		expect(rule.describe()).toEqual({ label: 'Before', arguments: [{ type: 'number', label: 'Original' }] })
		expect(rule.compile(2)('value', new ValidationContext(false))).toEqual({ valid: true, value: '2:value' })
	})

	it('does not infer async capability from child argument descriptors', () => {
		const rule = new Rule<string, [child: Schema<string, Record<never, never>, true>], false>({
			arguments: [Argument.schema<string, true>()],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		})

		expect(rule.async).toBe(false)
		expect(rule.describe()).toEqual({ arguments: [{ type: 'schema' }] })
	})

	it('refuses required descriptors after optional descriptors', () => {
		expect(
			() =>
				new Rule<string, [optional: string | undefined, required: number], false>({
					arguments: [Argument.optional(Argument.string()), Argument.number()],
					async: false,
					compile: () => (value, ctx) => ctx.valid(String(value)),
				}),
		).toThrow('Required Rule arguments cannot follow optional arguments')
	})
}
