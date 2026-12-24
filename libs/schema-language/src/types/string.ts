import { Language, Type } from '@gorchestra/schema'
import type { CompiledSchema, Schema, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'

export const stringType = Type.from<
	() => CompiledSchema<Schema<string, { min: typeof minimumLength }>>,
	{ min: typeof minimumLength }
>({
	label: 'String',
	rules: { min: minimumLength },
	compile: (): Validator<string> => (value) =>
		typeof value === 'string'
			? { valid: true, value }
			: { valid: false, errors: [{ path: [], messages: ['Must be a string'] }] },
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates strings and applies its minimum-length rule', () => {
		const string = Language.from({ types: { string: stringType }, codecs: {} }).compile().string
		expect(string().validate('long')).toEqual({ valid: true, value: 'long' })
		expect(string().min(2).validate('x')).toMatchObject({
			valid: false,
			errors: [{ path: [], messages: ['Too short'] }],
		})
	})
}
