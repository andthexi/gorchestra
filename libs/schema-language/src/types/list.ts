import { Argument, Language, Schema as SchemaInstance, Type } from '@gorchestra/schema'
import type { SchemaWithRules, ValidationError, Validator } from '@gorchestra/schema'

import { minimumLength } from '../rules/minimum-length.js'
import { collectChildren, prefixError } from './shared.js'

export type ListRules = { min: typeof minimumLength }
export type ListAuthoring = <Value, Async extends boolean>(
	element: SchemaInstance<Value, unknown, Async>,
) => SchemaWithRules<SchemaInstance<Value[], ListRules, Async>, ListRules>

export const listType: Type<ListAuthoring, ListRules> = Type.from<ListAuthoring, ListRules>({
	label: 'List',
	arguments: [Argument.schema({ label: 'Element schema' })],
	rules: { min: minimumLength },
	compile:
		<Value, Async extends boolean>(
			element: SchemaInstance<Value, unknown, Async>,
		): Validator<Value[], false, Async> =>
		(value, execution) => {
			if (!Array.isArray(value)) return { valid: false, errors: [{ path: [], messages: ['Must be an array'] }] }

			const children = Array.from(value as readonly unknown[], (item, index) => ({
				schema: element,
				value: item,
				path: (error: ValidationError) => prefixError(index, error).path,
			}))
			return collectChildren(execution, children, value as Value[]) as ReturnType<
				Validator<Value[], false, Async>
			>
		},
})

if (import.meta.vitest) {
	const { expect, it } = import.meta.vitest

	it('validates each item and retains its indexed error path', () => {
		const element = SchemaInstance.from<string>('element', (value) =>
			typeof value === 'string'
				? { valid: true, value }
				: { valid: false, errors: [{ path: [], messages: ['Must be text'] }] },
		)
		const list = Language.from({ list: listType }).compile().list(element)
		expect(list.validate(['ok', 2])).toEqual({
			valid: false,
			errors: [{ path: [1], messages: ['Must be text'] }],
		})
	})
}
