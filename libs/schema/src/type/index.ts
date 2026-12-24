import type { Arguments } from '../argument/index.js'
import { check } from '../argument/shared.js'
import { Rule } from '../rule/index.js'
import type { Compiler, Compiled, DefinitionForMode, ValidatorCompiler } from '../rule/index.js'
import { Schema } from '../schema/index.js'
import type { RuntimeRules } from '../schema/state.js'
import type { AuthoredSchema } from '../schema/types.js'
import type { Metadata, RuleDescription, Validator } from '../shared.js'
import { registerTypeAccess, runtimeTypeRules } from './shared.js'

export type ValueOf<Instance> = Instance extends Schema<infer Value, unknown, boolean> ? Value : never
export type CapabilityOf<Instance> = Instance extends Schema<unknown, unknown, infer Async> ? Async : false
export type ContainsSchema<Value> =
	Value extends Schema<unknown, unknown, boolean>
		? true
		: Value extends readonly unknown[]
			? ContainsSchema<Value[number]>
			: Value extends Record<string, unknown>
				? ContainsSchema<Value[keyof Value]>
				: false
export type PlainCompiler<Authoring extends Compiler> = (
	...args: Parameters<Authoring>
) => Validator<
	ValueOf<ReturnType<Authoring>>,
	boolean,
	ContainsSchema<Parameters<Authoring>[number]> extends true
		? CapabilityOf<ReturnType<Authoring>>
		: true extends ContainsSchema<Parameters<Authoring>[number]>
			? boolean
			: [CapabilityOf<ReturnType<Authoring>>] extends [true]
				? true
				: false
>
export type Compatible<Authoring extends Compiler, Rules extends RuntimeRules> = {
	[Key in keyof Rules]: Rules[Key] extends Rule<infer RuleCompiler>
		? ValueOf<ReturnType<Authoring>> extends ValueOf<ReturnType<RuleCompiler>>
			? Rules[Key]
			: never
		: never
}
export type TypeDefinition<Authoring extends Compiler, Rules extends RuntimeRules> = Metadata & {
	arguments?: Arguments
	compile: PlainCompiler<Authoring>
	rules?: Rules
} & ([CapabilityOf<ReturnType<Authoring>>] extends [true] ? { async: true } : { async?: false })

export class Type<
	Authoring extends Compiler,
	Rules extends RuntimeRules = Record<never, never>,
> extends Rule<Authoring> {
	readonly #rules: Rules
	readonly #arguments: Arguments
	readonly #compile: Authoring
	readonly #ownAsync: boolean

	static {
		registerTypeAccess((type) => {
			const instance = type as Type<Compiler, RuntimeRules>
			return {
				rules: instance.#rules,
				arguments: instance.#arguments,
				compile: instance.#compile as unknown as ValidatorCompiler,
				ownAsync: instance.#ownAsync,
			}
		})
	}

	protected constructor(definition: TypeDefinition<Authoring, Rules>) {
		const descriptors = definition.arguments ?? []
		const rules = definition.rules ?? ({} as Rules)
		let optional = false
		for (const argument of descriptors) {
			const descriptor = argument.describe()
			if (descriptor.type === 'optional') optional = true
			else check(optional, (input) => input === false, 'Required Type arguments cannot follow optional arguments')
		}
		const members = Schema.from('', () => ({ valid: true, value: undefined }))
		for (const name of Object.keys(rules))
			check(
				name,
				(input) => typeof input === 'string' && !(input in members),
				'Rule names cannot collide with Schema members',
			)
		super({ ...definition, compile: definition.compile as unknown as Authoring })
		this.#rules = rules
		this.#arguments = descriptors
		this.#compile = definition.compile as unknown as Authoring
		this.#ownAsync = definition.async === true
	}

	static override from<
		const Args extends Arguments = [],
		C extends ValidatorCompiler = ValidatorCompiler,
		Rules extends RuntimeRules = Record<never, never>,
	>(
		definition: DefinitionForMode<Args, C, false> & { rules?: Rules },
	): Type<
		keyof Rules extends never
			? Compiled<C, false>
			: Compiled<C, false> extends (...args: infer Parameters) => infer Instance
				? (...args: Parameters) => AuthoredSchema<ValueOf<Instance>, Rules, CapabilityOf<Instance>>
				: never,
		Rules
	>
	static override from<
		const Args extends Arguments = [],
		C extends ValidatorCompiler = ValidatorCompiler,
		Rules extends RuntimeRules = Record<never, never>,
	>(
		definition: DefinitionForMode<Args, C, true> & { rules?: Rules },
	): Type<
		keyof Rules extends never
			? Compiled<C, true>
			: Compiled<C, true> extends (...args: infer Parameters) => infer Instance
				? (...args: Parameters) => AuthoredSchema<ValueOf<Instance>, Rules, CapabilityOf<Instance>>
				: never,
		Rules
	>
	static override from<Authoring extends Compiler = never>(
		definition: TypeDefinition<NoInfer<Authoring>, Record<never, never>>,
	): Type<Authoring>
	static override from<Authoring extends Compiler = never, Rules extends RuntimeRules = Record<never, never>>(
		definition: TypeDefinition<NoInfer<Authoring>, Rules> & { rules: Rules & Compatible<Authoring, Rules> },
	): Type<Authoring, Rules>
	static override from(
		definition: Metadata & {
			arguments?: Arguments
			compile: ValidatorCompiler
			rules?: RuntimeRules
			async?: boolean
		},
	): Type<Compiler, RuntimeRules> {
		return new Type(definition as TypeDefinition<Compiler, RuntimeRules>)
	}

	override describe(): RuleDescription & { rules?: Record<string, RuleDescription> } {
		const rules = Object.fromEntries(
			Object.entries(runtimeTypeRules(this)).map(([name, rule]) => [name, rule.describe()]),
		)
		return { ...super.describe(), ...(Object.keys(rules).length === 0 ? {} : { rules }) }
	}
}
