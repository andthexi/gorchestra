import { type ArgumentValue } from './argumentValues.js'
import { type Metadata } from './utils.js'
import type { Validator, ValidatorFn } from './validators.js'

export type UseDescription = Metadata & { type: string; arguments?: unknown[] }

export type UseFactories<Value> = Record<
	string,
	(...args: never[]) => Use<Value, false> | Use<Value, true> | Use<Value, boolean>
>
export type UseAuthoring = UseFactories<unknown>[string]
export type UseFactory<Value, Args extends unknown[], Async extends boolean> = (...args: Args) => Use<Value, Async>
export type UseValue<Instance> = Instance extends Use<infer Value, infer _Async> ? Value : never
export type UseDefinition<Value, Args extends unknown[], Async extends boolean> = Metadata & {
	type: string
	validator: Validator<Value, Args, Async>
	arguments: { [Index in keyof Args]: ArgumentValue<Args[Index], unknown> }
}

type State<Value> = {
	type: string
	arguments: readonly ArgumentValue<unknown, unknown>[]
	validate: ValidatorFn<Value, boolean>
	async: boolean
	metadata: Metadata
}

export class Use<Value, Async extends boolean> {
	readonly #state: State<Value>

	protected constructor(source: State<Value> | Use<Value, boolean>) {
		this.#state = source instanceof Use ? source.#state : source
	}

	static from<Value, Args extends unknown[], Async extends boolean>(
		definition: UseDefinition<Value, Args, Async>,
	): Use<Value, Async> {
		const { type, validator, arguments: arguments_, ...metadata } = definition
		const args = [...arguments_]
		return new Use<Value, Async>({
			type,
			arguments: args,
			validate: validator.compile(...(args.map((argument) => argument.value) as Args)),
			async: validator.async,
			metadata: { ...metadata },
		})
	}

	get type(): string {
		return this.#state.type
	}
	get async(): Async {
		return this.#state.async as Async
	}

	compile(): ValidatorFn<Value, Async> {
		return this.#state.validate
	}

	metadata(metadata: Metadata): Use<Value, Async> {
		return new Use<Value, Async>({
			...this.#state,
			async: this.async,
			metadata: { ...this.#state.metadata, ...metadata },
		})
	}

	describe(): UseDescription {
		return {
			type: this.#state.type,
			...(this.#state.arguments.length === 0
				? {}
				: { arguments: this.#state.arguments.map((argument) => argument.describe()) }),
			...this.#state.metadata,
		}
	}
}

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest
	it('binds once while preserving lazy arguments and immutable metadata', async () => {
		const { ArgumentValue } = await import('./argumentValues.js')
		const { Validator, ValidationContext } = await import('./validators.js')
		let compilations = 0,
			descriptions = 0
		const validator = new Validator<string, [prefix: string], false>((prefix) => {
			compilations += 1
			return (value, ctx) => ctx.valid(prefix + String(value))
		}, false)
		const argument = new ArgumentValue('prefix:', (value) => {
			descriptions += 1
			return value
		})
		const use = Use.from({ type: 'prefix', validator, arguments: [argument] })
		const annotated = use.metadata({ label: 'Named' })
		expectTypeOf<typeof use>().toEqualTypeOf<Use<string, false>>()
		expect(compilations).toBe(1)
		expect(use.compile()('value', new ValidationContext(false))).toEqual({ valid: true, value: 'prefix:value' })
		expect(descriptions).toBe(0)
		expect(annotated.describe()).toEqual({ type: 'prefix', arguments: ['prefix:'], label: 'Named' })
		expect(use.describe()).toEqual({ type: 'prefix', arguments: ['prefix:'] })
		expect(use.type).toBe('prefix')
		expect(use.async).toBe(false)
		expect(descriptions).toBe(2)
	})
}
