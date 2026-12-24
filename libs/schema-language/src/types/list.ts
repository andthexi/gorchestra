import { Argument, Language, Schema, Type } from '@gorchestra/schema'
import type { SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'

export type ListRules = { min: typeof minimumLength }
export type ListAuthoring = <Value>(element: Schema<Value>) => SchemaWithRules<Schema<Value[]>, ListRules>

export const listType: Type<ListAuthoring, ListRules> = Type.from<ListAuthoring, ListRules>({
	label: 'List',
	arguments: [Argument.schema({ label: 'Element schema' })],
	rules: { min: minimumLength },
	compile:
		<Value>(element: Schema<Value>): Validator<Value[]> =>
		(value) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const errors: ValidationError[] = []
			for (const [index, item] of (value as readonly unknown[]).entries()) {
				const result = Reflect.apply(element.validate, element, [item])
				if (!result.valid)
					errors.push(...result.errors.map((error) => ({ ...error, path: [index, ...error.path] })))
			}
			return errors.length === 0 ? { valid: true, value: value as Value[] } : { valid: false, errors }
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates each item and retains its indexed error path', () => {
		const element = Schema.from<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const list = Language.from({ types: { list: listType }, codecs: {} })
			.compile()
			.list(element)
		expect(list.validate(['ok', 2])).toEqual({
			valid: false,
			errors: [{ path: [1], messages: ['Must be text'] }],
		})
	})
}
