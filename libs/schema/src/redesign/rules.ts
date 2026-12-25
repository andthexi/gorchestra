import { v, type Pipe } from 'valleyed'

import { Argument, type ArgumentDescription, type ArgumentLanguage } from './arguments.js'
import type { ArgumentValue, ArgumentValues } from './argumentValues.js'
import { Schema, type SchemaAuthoring, type SchemaFactory, type SchemaValue } from './schemas.js'
import type { Metadata } from './utils.js'
import { ValidationContext, Validator, type ValidatorFn } from './validators.js'

export type RuleDescription = Metadata & { arguments?: ArgumentDescription[] }
export type RuleApplication = Metadata & {
	type: string
	arguments?: RestoredArguments<Parameters<SchemaAuthoring>>
}

type DescribedValue = Parameters<Argument<unknown>['restore']>[0]
type ArgumentDefinitions<Args extends unknown[]> = {
	[Index in keyof Args]-?: Argument<
		Args[Index],
		DescribedValue,
		Record<never, never> extends Pick<Args, Index> ? true : false
	>
}
// A registry's never[] signature erases inputs; it cannot describe restored values.
type RestoredArguments<Args extends unknown[]> = number extends Args['length']
	? [Args[number]] extends [never]
		? unknown[]
		: Args
	: Args

export type RuleDefinition<Authoring extends SchemaAuthoring> = Metadata & {
	compile: (
		...args: Parameters<Authoring>
	) => ValidatorFn<SchemaValue<ReturnType<Authoring>>, ReturnType<Authoring>['async']>
	arguments: ArgumentDefinitions<Parameters<Authoring>>
	async: ReturnType<Authoring>['async']
}

export class Rule<Authoring extends SchemaAuthoring> extends Validator<
	SchemaValue<ReturnType<Authoring>>,
	Parameters<Authoring>,
	ReturnType<Authoring>['async']
> {
	readonly #arguments: readonly Argument<unknown, DescribedValue, boolean>[]
	readonly #metadata: Metadata

	protected constructor({ compile, arguments: arguments_, async, ...metadata }: RuleDefinition<Authoring>) {
		const args = [...arguments_]
		let optional = false
		for (const argument of args) {
			const isOptional = argument.optional
			if (optional && !isOptional) throw new Error('Required Rule arguments cannot follow optional arguments')
			optional ||= isOptional
		}
		super(compile, async)
		this.#arguments = args as unknown as readonly Argument<unknown, DescribedValue, boolean>[]
		this.#metadata = { ...metadata }
	}

	static from<Authoring extends SchemaAuthoring>(definition: RuleDefinition<Authoring>): Rule<Authoring> {
		return new Rule(definition)
	}

	protected get argumentDefinitions(): readonly Argument<unknown, DescribedValue, boolean>[] {
		return [...this.#arguments]
	}

	bindArguments(...args: Parameters<Authoring>): ArgumentValue<unknown, unknown>[] {
		return args.map((value, index) => this.#arguments[index]!.value(value))
	}

	protected argumentsPipe(
		argsArr: ReadonlyArray<Argument<unknown, DescribedValue, boolean>>,
		language: ArgumentLanguage,
	) {
		return v
			.defaults(v.array(v.any<unknown>()), [])
			.pipe(
				v.max(argsArr.length, 'Too many Rule arguments'),
				v.custom(
					(value) => argsArr.slice(value.length).every((argument) => argument.optional),
					'Missing required Rule arguments',
				),
			)
			.pipe(
				(value) =>
					value.map((v, index) => argsArr[index]!.restore(v, language)) as RestoredArguments<
						Parameters<Authoring>
					>,
			)
	}

	author(name: string): Authoring {
		return ((...args: Parameters<Authoring>) =>
			Schema.from({
				type: name,
				validator: this,
				arguments: this.bindArguments(...args) as unknown as ArgumentValues<Parameters<Authoring>>,
				rules: {},
			})) as unknown as Authoring
	}

	restorePipe(name: string, language: ArgumentLanguage) {
		return v.object({
			type: v.is(name),
			arguments: this.argumentsPipe(this.#arguments, language),
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}) as Pipe<RuleApplication, RuleApplication>
	}

	metadata(metadata: Metadata): Rule<Authoring> {
		return new Rule<Authoring>({
			...this.#metadata,
			...metadata,
			compile: this.compile.bind(this),
			arguments: this.#arguments as unknown as RuleDefinition<Authoring>['arguments'],
			async: this.async,
		})
	}

	describe(): RuleDescription {
		const args = this.#arguments.map((argument) => argument.describe())
		return { ...this.#metadata, ...(args.length === 0 ? {} : { arguments: args }) }
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { MaybeString } = await import('./arguments.fixtures.test.js')

	it('describes the reusable definition and inherits typed argument compilation', () => {
		const rule = Rule.from<SchemaFactory<string, [minimum: number, message?: string], false>>({
			label: 'Minimum length',
			description: 'Requires enough characters',
			arguments: [Argument.number({ label: 'Minimum' }), new MaybeString()],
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
				{ type: 'number', optional: false, label: 'Minimum', kind: { type: 'primitive' } },
				{ type: 'string', optional: true, kind: { type: 'primitive' } },
			],
		}
		const ctx = new ValidationContext(false)

		expect(rule).toBeInstanceOf(Validator)
		expect(rule.async).toBe(false)
		expect(rule.describe()).toEqual(expected)
		expect(rule.compile(2)('text', ctx)).toEqual({ valid: true, value: 'text' })
		expect(rule.compile(2)('x', ctx)).toEqual({
			valid: false,
			error: expect.objectContaining({ errors: [{ path: [], messages: ['Too short'] }] }) as unknown,
		})
		expect(rule.compile(3, 'Custom')('x', ctx)).toEqual({
			valid: false,
			error: expect.objectContaining({ errors: [{ path: [], messages: ['Custom'] }] }) as unknown,
		})
		expect(rule.describe()).toEqual(expected)
	})

	it('copies metadata without losing the compiler, descriptors, or existing metadata', () => {
		let compilations = 0
		const original = Rule.from<SchemaFactory<string, [minimum: number, message?: string], false>>({
			label: 'Original',
			description: 'Original description',
			arguments: [Argument.number(), new MaybeString()],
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
			error: expect.objectContaining({ errors: [{ path: [], messages: ['Custom'] }] }) as unknown,
		})
		expect(compilations).toBe(2)
		expect(copy.async).toBe(false)
		expect(copy.describe()).toEqual({ ...original.describe(), label: 'Copy', description: 'Updated' })
		expect(original.describe().label).toBe('Original')
		expect(original.describe().description).toBe('Original description')
	})

	it('restores raw positional arguments without binding or compiling them', async () => {
		const { Language } = await import('./languages.js')
		let compilations = 0
		const rule = Rule.from<SchemaFactory<string, [minimum: number, message?: string], false>>({
			arguments: [Argument.number(), new MaybeString()],
			async: false,
			compile: (minimum, message) => {
				compilations += 1
				return (value, ctx) => ctx.valid(`${minimum}:${String(value)}:${message ?? '-'}`)
			},
		})
		const language = Language.from({ types: {}, codecs: {} })
		const supplied = Object.freeze([4, 'Custom'])
		const pipe = rule.restorePipe('minimum', language)
		const recipe = v.assert(pipe, { type: 'minimum', arguments: supplied })
		const restored = recipe.arguments!
		const omitted = v.assert(pipe, { type: 'minimum', arguments: [4] }).arguments!
		const explicit = v.assert(pipe, { type: 'minimum', arguments: [4, undefined] }).arguments!

		expectTypeOf<typeof recipe>().toEqualTypeOf<RuleApplication>()
		expect(restored).toEqual([4, 'Custom'])
		expect(restored).not.toBe(supplied)
		expect(omitted).toEqual([4])
		expect(explicit).toEqual([4, undefined])
		expect(1 in explicit).toBe(true)
		expect(compilations).toBe(0)
		expect(
			rule
				.author('minimum')(restored[0] as number, restored[1] as string | undefined)
				.validate('value'),
		).toEqual({ valid: true, value: '4:value:Custom' })
		expect(compilations).toBe(1)
	})

	it('preserves async compilation and inherited metadata on a metadata copy', async () => {
		const original = Rule.from<SchemaFactory<string, [prefix: string], true>>({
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

	it('supports zero-argument definitions without adding an empty descriptor list', async () => {
		const { Language } = await import('./languages.js')
		const rule = Rule.from<SchemaFactory<string, [], false>>({
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		})

		const supplied: unknown[] = []
		const restored = v.assert(rule.restorePipe('empty', Language.from({ types: {}, codecs: {} })), {
			type: 'empty',
			arguments: supplied,
		}).arguments!

		expect(restored).toEqual([])
		expect(restored).not.toBe(supplied)
		expect(rule.describe()).toEqual({})
		expect(rule.compile()(37, new ValidationContext(false))).toEqual({ valid: true, value: '37' })
	})

	it('inherits declared async capability and preserves asynchronous outputs', async () => {
		const rule = Rule.from<SchemaFactory<string, [], true>>({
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
		const rule = Rule.from<SchemaFactory<string, [minimum: number], false>>(definition)
		definition.label = 'After'
		definition.compile = () => (value, ctx) => ctx.valid(String(value))
		arguments_[0] = Argument.number({ label: 'Changed' })

		expect(rule.describe()).toEqual({
			label: 'Before',
			arguments: [{ type: 'number', optional: false, label: 'Original', kind: { type: 'primitive' } }],
		})
		expect(rule.compile(2)('value', new ValidationContext(false))).toEqual({ valid: true, value: '2:value' })
	})

	it('does not infer async capability from child argument descriptors', () => {
		const rule = Rule.from<SchemaFactory<string, [child: Schema<string, Record<never, never>, true>], false>>({
			arguments: [Argument.schema<string, true>()],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		})

		expect(rule.async).toBe(false)
		expect(rule.describe()).toEqual({
			arguments: [{ type: 'schema', optional: false, kind: { type: 'primitive' } }],
		})
	})

	it('retains a generic authoring signature through metadata copies', async () => {
		type Delegate = <Value>(
			child: Schema<Value, Record<never, never>, false>,
		) => Schema<Value, Record<never, never>, true>
		const delegate = Rule.from<Delegate>({
			arguments: [Argument.schema()],
			async: true,
			compile:
				<Value>(child: Schema<Value, Record<never, never>, false>): ValidatorFn<Value, true> =>
				async (value, ctx) => {
					const result = await ctx.run(child, value)
					switch (result.valid) {
						case true:
							return ctx.valid(result.value)
						case false:
							return ctx.invalid(result.error.errors)
						default:
							throw new Error('Invalid child result')
					}
				},
		})
		const number = Schema.from({
			type: 'number',
			validator: new Validator<number, [], false>(() => (value, ctx) => ctx.valid(Number(value)), false),
			arguments: [],
			rules: {},
		})
		const text = Schema.from({
			type: 'text',
			validator: new Validator<string, [], false>(() => (value, ctx) => ctx.valid(String(value)), false),
			arguments: [],
			rules: {},
		})
		const author = delegate.metadata({ label: 'Copied' }).author('delegate')
		const numeric = author(number)
		const textual = author(text)

		expectTypeOf<typeof numeric>().toEqualTypeOf<Schema<number, Record<never, never>, true>>()
		expectTypeOf<typeof textual>().toEqualTypeOf<Schema<string, Record<never, never>, true>>()
		expect(await numeric.validateAsync('37')).toEqual({ valid: true, value: 37 })
		expect(await textual.validateAsync(37)).toEqual({ valid: true, value: '37' })
		expect(numeric.describe()).toEqual({ type: 'delegate', arguments: [{ type: 'number' }] })
	})

	it('refuses required descriptors after optional descriptors', () => {
		expect(() =>
			Rule.from<SchemaFactory<string, [optional: string | undefined, required: number], false>>({
				arguments: [new MaybeString() as unknown as Argument<string | undefined>, Argument.number()],
				async: false,
				compile: () => (value, ctx) => ctx.valid(String(value)),
			}),
		).toThrow('Required Rule arguments cannot follow optional arguments')
	})
}
