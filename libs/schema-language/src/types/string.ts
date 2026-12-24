import { Language, Type } from '@gorchestra/schema'
import type { Schema, SchemaWithRules, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'

export type StringRules = { min: typeof minimumLength }
export type StringAuthoring = () => SchemaWithRules<Schema<string>, StringRules>

export const stringType: Type<StringAuthoring, StringRules> = Type.from<StringAuthoring, StringRules>({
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
