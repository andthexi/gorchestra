import { Argument, Language, Rule, Type } from '@gorchestra/schema'
import type { Schema, SchemaWithRules, Validator } from '@gorchestra/schema'

export const minimumLength = Rule.from({
	label: 'Minimum length',
	arguments: [Argument.number({ label: 'Minimum' }), Argument.optional(Argument.string({ label: 'Error message' }))],
	compile:
		(minimum: number, message?: string): Validator<string | readonly unknown[]> =>
		(value) => {
			if (typeof value !== 'string' && !Array.isArray(value))
				return { valid: false, errors: [{ path: [], messages: ['Must be a string or an array'] }] }
			return value.length >= minimum
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: [message ?? 'Too short'] }] }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates string and list lengths with optional custom messages', () => {
		type Rules = { min: typeof minimumLength }
		type Authoring = () => SchemaWithRules<Schema<string | readonly unknown[], Rules>, Rules>
		const minimumLengthType = Type.from<Authoring, Rules>({
			rules: { min: minimumLength },
			compile: () => (value: unknown) => ({ valid: true, value: value as string | readonly unknown[] }),
		})
		const min = Language.from({ types: { value: minimumLengthType }, codecs: {} })
			.compile()
			.value().min
		expect(min(3).validate('text')).toEqual({ valid: true, value: 'text' })
		expect(min(2).validate('x')).toEqual({
			valid: false,
			errors: [{ path: [], messages: ['Too short'] }],
		})
		expect(min(1, 'Needs one item').validate([])).toEqual({
			valid: false,
			errors: [{ path: [], messages: ['Needs one item'] }],
		})
	})
}
