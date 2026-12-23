import type { Arguments, InferArguments } from '../argument/index.js'
import { checkedDescriptor, validDescriptorList, check, isRecord, validMetadataFields } from '../argument/shared.js'
import { Schema } from '../schema/index.js'
import type { Metadata, Validator } from '../shared.js'
import { RuleRuntime } from './shared.js'
import type { RuleCompare } from './shared.js'

export type Compiler = (...args: never[]) => Schema<unknown>
export type ValidatorCompiler = (...args: never[]) => Validator<unknown>
export type Compiled<C extends ValidatorCompiler> = C extends (...args: infer Args) => Validator<infer Value>
	? (...args: Args) => Schema<Value>
	: never
export type InferredRuleDefinition<Args extends Arguments, C extends ValidatorCompiler> = Metadata & {
	arguments?: Args
	compile: C & ((...args: InferArguments<Args>) => Validator<unknown>)
	guarantee?: (
		required: Readonly<InferArguments<NoInfer<Args>>>,
		provided: Readonly<InferArguments<NoInfer<Args>>>,
	) => boolean
}
type RuleCompareArguments<Args extends readonly unknown[]> = [Readonly<Args>, Readonly<Args>]
export type Rule<
	C extends Compiler,
	Comparison extends (...parameters: never[]) => boolean = RuleCompare,
> = RuleRuntime<C, Comparison>
class RuleFactory<
	C extends Compiler,
	Comparison extends (...parameters: never[]) => boolean = RuleCompare,
> extends RuleRuntime<C, Comparison> {
	private constructor(
		definition: Metadata & { readonly compile: C; readonly guarantee?: Comparison; readonly arguments: Arguments },
	) {
		super({
			compile: definition.compile,
			...(definition.guarantee === undefined ? {} : { guarantee: definition.guarantee }),
			arguments: definition.arguments,
			metadata: {
				...(definition.label === undefined ? {} : { label: definition.label }),
				...(definition.description === undefined ? {} : { description: definition.description }),
			},
		})
	}
	static from<const Args extends Arguments = [], C extends ValidatorCompiler = ValidatorCompiler>(
		this: void,
		definition: InferredRuleDefinition<Args, C>,
	): Rule<Compiled<C>, (...parameters: RuleCompareArguments<InferArguments<Args>>) => boolean> {
		check(definition, validRuleDefinition, 'Invalid Rule definition or argument ordering')
		const compile = new Proxy(definition.compile, {
			apply(target, receiver, args: unknown[]) {
				return Schema.from(Reflect.apply(target, receiver, args) as Validator<unknown>)
			},
		}) as unknown as Compiled<C>
		return new RuleFactory<Compiled<C>, (...parameters: RuleCompareArguments<InferArguments<Args>>) => boolean>({
			...definition,
			compile,
			arguments: definition.arguments ?? [],
		})
	}
}
export const Rule = Object.assign(RuleRuntime, { from: RuleFactory.from })
function validRuleDefinition(value: unknown): boolean {
	if (
		!isRecord(value) ||
		typeof value.compile !== 'function' ||
		(value.guarantee !== undefined && typeof value.guarantee !== 'function') ||
		!validMetadataFields(value)
	)
		return false
	const args = value.arguments === undefined ? [] : value.arguments
	if (!validDescriptorList(args)) return false
	let optional = false
	for (const argument of args) {
		const descriptor = checkedDescriptor(argument)
		if (descriptor.type === 'optional') optional = true
		else if (optional) return false
	}
	return true
}
