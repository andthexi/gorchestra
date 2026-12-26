import { v } from 'valleyed'
import type { Pipe } from 'valleyed'

import { Argument } from './arguments.js'
import type { ArgumentDescription, ArgumentLanguage } from './arguments.js'
import type { ArgumentValue, ArgumentValues } from './argumentValues.js'
import type { Acceptance, Guarantee, ProofCompiler } from './guarantees.js'
import type { Schema } from './schemas.js'
import { Use } from './uses.js'
import type { UseAuthoring, UseDescription, UseFactory, UseValue } from './uses.js'
import { catchValidationError } from './utils.js'
import type { Metadata } from './utils.js'
import { ValidationContext, Validator } from './validators.js'
import type { ValidatorFn } from './validators.js'

type RuleArguments<Authoring extends UseAuthoring> = RuleDefinition<Authoring>['arguments'][number][]

export type RuleAuthoring<Value, Args extends unknown[], Async extends boolean> = UseFactory<Value, Args, Async>
export type RuleDescription = Metadata & { arguments?: ArgumentDescription[] }
export type RuleInstance = Pick<Rule<UseAuthoring>, 'use' | 'describe' | 'restorePipe'>
export type RuleDefinition<Authoring extends UseAuthoring> = Metadata & {
	guarantee: Guarantee<ProofCompiler<Parameters<Authoring>, Acceptance<unknown>>>
	compile: (
		...args: Parameters<Authoring>
	) => ValidatorFn<UseValue<ReturnType<Authoring>>, ReturnType<Authoring>['async']>
	arguments: Parameters<Authoring> extends infer Args extends unknown[]
		? {
				[Index in keyof Args]-?: Record<never, never> extends Pick<Args, Index>
					? | Argument<Args[Index], Parameters<Argument<unknown>['restore']>[0], true>
						| Argument<Exclude<Args[Index], undefined>, Parameters<Argument<unknown>['restore']>[0], true>
					: Argument<Args[Index], Parameters<Argument<unknown>['restore']>[0], false>
			}
		: never
	async: ReturnType<Authoring>['async']
}

export class Rule<Authoring extends UseAuthoring> extends Validator<
	UseValue<ReturnType<Authoring>>,
	Parameters<Authoring>,
	ReturnType<Authoring>['async'],
	Acceptance<unknown>
> {
	readonly #arguments: RuleArguments<Authoring>
	readonly #metadata: Metadata

	protected constructor({
		compile,
		arguments: arguments_,
		async,
		guarantee,
		...metadata
	}: RuleDefinition<Authoring>) {
		const args = [...arguments_]
		let optional = false
		for (const argument of args) {
			const isOptional = argument.optional
			if (optional && !isOptional) throw new Error('Required Rule arguments cannot follow optional arguments')
			optional ||= isOptional
		}
		super(compile, async, guarantee)
		this.#arguments = args
		this.#metadata = { ...metadata }
	}

	static from<Authoring extends UseAuthoring>(definition: RuleDefinition<Authoring>): Rule<Authoring> {
		return new Rule(definition)
	}

	protected get argumentDefinitions(): RuleDefinition<Authoring>['arguments'][number][] {
		return [...this.#arguments]
	}

	bindArguments(
		...args: Parameters<Authoring>
	): ArgumentValue<Parameters<Authoring>[number], Parameters<Argument<unknown>['restore']>[0]>[] {
		return args.map((value, index) =>
			(
				this.#arguments[index] as Argument<
					Parameters<Authoring>[number],
					Parameters<Argument<unknown>['restore']>[0],
					boolean
				>
			).value(value),
		)
	}

	protected argumentsPipe(argsArr: RuleDefinition<Authoring>['arguments'][number][], language: ArgumentLanguage) {
		return v.defaults(v.array(v.any<unknown>()), []).pipe(
			v.max(argsArr.length, 'Too many Rule arguments'),
			v.custom(
				(value) => argsArr.slice(value.length).every((argument) => argument.optional),
				'Missing required Rule arguments',
			),
			(value: unknown[]) => {
				const pipes = argsArr
					.slice(0, value.length)
					.map((arg) => catchValidationError((i) => arg.restore(i, language)))
				return v.compile(v.tuple(pipes))(value)
			},
		)
	}

	use(name: string): Authoring {
		return ((...args: Parameters<Authoring>) =>
			Use.from({
				type: name,
				validator: this,
				arguments: this.bindArguments(...args) as unknown as ArgumentValues<Parameters<Authoring>>,
			})) as unknown as Authoring
	}

	restorePipe(name: string, language: ArgumentLanguage) {
		return v.object({
			type: v.is(name),
			arguments: this.argumentsPipe(this.#arguments, language),
			label: v.optional(v.string()),
			description: v.optional(v.string()),
		}) as Pipe<UseDescription, UseDescription>
	}

	metadata(metadata: Metadata): Rule<Authoring> {
		return new Rule<Authoring>({
			...this.#metadata,
			...metadata,
			compile: this.compile.bind(this),
			arguments: this.#arguments as unknown as RuleDefinition<Authoring>['arguments'],
			async: this.async,
			guarantee: this.guarantee,
		})
	}

	describe(): RuleDescription {
		const args = this.#arguments.map((argument) => argument.describe())
		return { ...this.#metadata, ...(args.length === 0 ? {} : { arguments: args }) }
	}
}

if (import.meta.vitest) {
	const { Guarantee } = await import('./guarantees.js')
	const { expect, expectTypeOf, it } = import.meta.vitest
	const { MaybeString } = await import('./arguments.fixtures.test.js')
	const { Schema } = await import('./schemas.js')
	const { assertPipe } = await import('./utils.js')

	it('describes the reusable definition and inherits typed argument compilation', () => {
		const rule = Rule.from<UseFactory<string, [minimum: number, message?: string], false>>({
			guarantee: Guarantee.none(),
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

		expect(rule.describe()).toEqual(expected)
	})

	it('copies metadata without losing the compiler, descriptors, or existing metadata', () => {
		let compilations = 0
		const original = Rule.from<UseFactory<string, [minimum: number, message?: string], false>>({
			guarantee: Guarantee.none(),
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
		const rule = Rule.from<UseFactory<string, [minimum: number, message?: string], false>>({
			guarantee: Guarantee.none(),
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
		const recipe = assertPipe(pipe, { type: 'minimum', arguments: supplied })
		const restored = recipe.arguments!
		const omitted = assertPipe(pipe, { type: 'minimum', arguments: [4] }).arguments!
		const explicit = assertPipe(pipe, { type: 'minimum', arguments: [4, undefined] }).arguments!

		expectTypeOf<typeof recipe>().toEqualTypeOf<UseDescription>()
		expect(restored).toEqual([4, 'Custom'])
		expect(restored).not.toBe(supplied)
		expect(omitted).toEqual([4])
		expect(explicit).toEqual([4, undefined])
		expect(1 in explicit).toBe(true)
		expect(compilations).toBe(0)
		expect(
			rule
				.use('minimum')(restored[0] as number, restored[1] as string | undefined)
				.compile()('value', new ValidationContext(false)),
		).toEqual({ valid: true, value: '4:value:Custom' })
		expect(compilations).toBe(1)
	})

	it('preserves async compilation and inherited metadata on a metadata copy', async () => {
		const original = Rule.from<UseFactory<string, [prefix: string], true>>({
			guarantee: Guarantee.none(),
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
		const rule = Rule.from<UseFactory<string, [], false>>({
			guarantee: Guarantee.none(),
			arguments: [],
			async: false,
			compile: () => (value, ctx) => ctx.valid(String(value)),
		})

		const supplied: unknown[] = []
		const restored = assertPipe(rule.restorePipe('empty', Language.from({ types: {}, codecs: {} })), {
			type: 'empty',
			arguments: supplied,
		}).arguments!

		expect(restored).toEqual([])
		expect(restored).not.toBe(supplied)
		expect(rule.describe()).toEqual({})
		expect(rule.compile()(37, new ValidationContext(false))).toEqual({ valid: true, value: '37' })
	})

	it('snapshots definition metadata, descriptors, and the compiler', () => {
		const arguments_: [Argument<number>] = [Argument.number({ label: 'Original' })]
		const definition = {
			guarantee: Guarantee.none(),
			label: 'Before',
			arguments: arguments_,
			async: false as const,
			compile:
				(minimum: number): ValidatorFn<string, false> =>
				(value, ctx) =>
					ctx.valid(`${minimum}:${String(value)}`),
		}
		const rule = Rule.from<UseFactory<string, [minimum: number], false>>(definition)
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
		const rule = Rule.from<UseFactory<string, [child: Schema<string, Record<never, never>, true>], false>>({
			guarantee: Guarantee.none(),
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
		const { Guarantee } = await import('./guarantees.js')
		type Delegate = <Value>(child: Schema<Value, Record<never, never>, false>) => Use<Value, true>
		const delegate = Rule.from<Delegate>({
			arguments: [Argument.schema()],
			async: true,
			guarantee: Guarantee.none(),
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
			validator: new Validator<number, [], false>(
				() => (value, ctx) => ctx.valid(Number(value)),
				false,
				Guarantee.none(),
			),
			arguments: [],
			availableUses: {},
		})
		const text = Schema.from({
			type: 'text',
			validator: new Validator<string, [], false>(
				() => (value, ctx) => ctx.valid(String(value)),
				false,
				Guarantee.none(),
			),
			arguments: [],
			availableUses: {},
		})
		const copy = delegate.metadata({ label: 'Copied' })
		const author = copy.use('delegate')
		const numeric = author(number)
		const textual = author(text)

		expect(copy.guarantee).toBe(delegate.guarantee)
		expectTypeOf<typeof numeric>().toEqualTypeOf<Use<number, true>>()
		expectTypeOf<typeof textual>().toEqualTypeOf<Use<string, true>>()
		expect(await numeric.compile()('37', new ValidationContext(true))).toEqual({ valid: true, value: 37 })
		expect(await textual.compile()(37, new ValidationContext(true))).toEqual({ valid: true, value: '37' })
		expect(numeric.describe()).toEqual({ type: 'delegate', arguments: [{ type: 'number' }] })
	})

	it('refuses required descriptors after optional descriptors', () => {
		expect(() =>
			Rule.from<UseFactory<string, [optional: string | undefined, required: number], false>>({
				guarantee: Guarantee.none(),
				arguments: [new MaybeString() as unknown as Argument<string | undefined>, Argument.number()],
				async: false,
				compile: () => (value, ctx) => ctx.valid(String(value)),
			}),
		).toThrow('Required Rule arguments cannot follow optional arguments')
	})
}
