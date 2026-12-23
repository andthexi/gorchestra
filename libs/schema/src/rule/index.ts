import { PipeError } from 'valleyed'

import { Argument, checkedDescriptor, validDescriptorList } from '../argument/index.js'
import type { Arguments, InferArguments } from '../argument/index.js'
import { check, isRecord, validMetadataFields } from '../argument/shared.js'
import type { Metadata, RuleDescription, ValidationResult } from '../shared.js'
export type { RuleDescription } from '../shared.js'

export type RuleDefinition<Value, Args extends Arguments = []> = Metadata & {
	arguments?: Args
	validate: (value: Value, args: InferArguments<Args>) => ValidationResult
}

export class Rule<Value, const Args extends Arguments = []> {
	readonly arguments: Args
	readonly validate: RuleDefinition<Value, Args>['validate']
	readonly label: string | undefined
	readonly description: string | undefined

	constructor(definition: RuleDefinition<Value, Args>) {
		check(definition, validRuleDefinition, 'Invalid Rule definition or argument ordering')
		this.arguments = (definition.arguments === undefined ? [] : definition.arguments) as unknown as Args
		this.validate = definition.validate
		this.label = definition.label
		this.description = definition.description
	}

	describe(): RuleDescription {
		const arguments_ = this.arguments.map((argument) => checkedDescriptor(argument))
		return {
			...(this.label === undefined ? {} : { label: this.label }),
			...(this.description === undefined ? {} : { description: this.description }),
			...(arguments_.length === 0 ? {} : { arguments: arguments_ }),
		}
	}
}

function validRuleDefinition(value: unknown): boolean {
	if (!isRecord(value) || typeof value.validate !== 'function' || !validMetadataFields(value)) return false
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

if (import.meta.vitest) {
	const { expect, expectTypeOf, it } = import.meta.vitest

	it('preserves argument types, validation behavior, and descriptions', () => {
		const minimumLength = new Rule({
			label: 'Minimum length',
			arguments: [Argument.number(), Argument.optional(Argument.string())],
			validate: (value: string, [minimum, message]) =>
				value.length >= minimum ? true : (message ?? 'Too short'),
		})

		expectTypeOf<Parameters<typeof minimumLength.validate>[1]>().toEqualTypeOf<[number, (string | undefined)?]>()
		expect(minimumLength.validate('text', [3])).toBe(true)
		expect(minimumLength.validate('x', [2, 'Small'])).toBe('Small')
		expect(minimumLength.describe()).toEqual({
			label: 'Minimum length',
			arguments: [{ type: 'number' }, { type: 'optional', argument: { type: 'string' } }],
		})
	})

	it('rejects required Rule arguments following an optional one', () => {
		expect(
			() =>
				new Rule({
					arguments: [Argument.optional(Argument.string()), Argument.number()],
					validate: (_value: unknown) => true,
				}),
		).toThrow(PipeError)
	})
}
