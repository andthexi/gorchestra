import { Argument, Rule } from '@gorchestra/schema'

export const minimumLength = new Rule({
	label: 'Minimum length',
	arguments: [Argument.number({ label: 'Minimum' }), Argument.optional(Argument.string({ label: 'Error message' }))],
	validate: (value: string | readonly unknown[], [minimum, message]) =>
		value.length >= (minimum ?? 0) ? true : (message ?? 'Too short'),
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates string and list lengths with optional custom messages', () => {
		expect(minimumLength.validate('text', [3])).toBe(true)
		expect(minimumLength.validate('x', [2])).toBe('Too short')
		expect(minimumLength.validate([], [1, 'Needs one item'])).toBe('Needs one item')
	})
}
